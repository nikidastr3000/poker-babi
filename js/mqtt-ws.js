/**
 * Minimal zero-dependency MQTT 3.1.1 over WebSocket (WSS) client.
 * Uses pure binary framing with proper UTF-8 byte lengths (safe for Cyrillic & emoji).
 * Works across Safari iOS, Android Chrome, Firefox, and in-app WebViews over port 443/8884/8084.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeRemainingLength(length) {
  const bytes = [];
  let x = length;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (x > 0);
  return bytes;
}

export function encodeUtf8String(str) {
  const bytes = textEncoder.encode(String(str));
  const len = bytes.length;
  const out = new Uint8Array(2 + len);
  out[0] = (len >>> 8) & 0xff;
  out[1] = len & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function wrapPacket(headerByte, bodyChunks) {
  const body = concatBytes(bodyChunks);
  const remLen = Uint8Array.from(encodeRemainingLength(body.length));
  return concatBytes([Uint8Array.of(headerByte), remLen, body]);
}

export function encodeConnect(clientId, keepAliveSec = 25) {
  const protoName = encodeUtf8String('MQTT');
  const protoLevel = Uint8Array.of(0x04); // MQTT 3.1.1
  const connectFlags = Uint8Array.of(0x02); // Clean Session
  const keepAlive = Uint8Array.of((keepAliveSec >>> 8) & 0xff, keepAliveSec & 0xff);
  const idField = encodeUtf8String(clientId);
  return wrapPacket(0x10, [protoName, protoLevel, connectFlags, keepAlive, idField]);
}

export function encodeSubscribe(packetId, topics) {
  const idBytes = Uint8Array.of((packetId >>> 8) & 0xff, packetId & 0xff);
  const topicChunks = [];
  for (const topic of topics) {
    topicChunks.push(encodeUtf8String(topic), Uint8Array.of(0x00)); // QoS 0
  }
  return wrapPacket(0x82, [idBytes, ...topicChunks]);
}

export function encodePublish(topic, payloadStr, { retain = false } = {}) {
  const headerByte = retain ? 0x31 : 0x30; // QoS 0, optional retain bit
  const topicBytes = encodeUtf8String(topic);
  const payloadBytes = textEncoder.encode(String(payloadStr ?? ''));
  return wrapPacket(headerByte, [topicBytes, payloadBytes]);
}

export function encodePingreq() {
  return Uint8Array.of(0xc0, 0x00);
}

export function encodeDisconnect() {
  return Uint8Array.of(0xe0, 0x00);
}

/**
 * Parse zero or more complete MQTT packets from a byte buffer.
 * Returns { packets, remainder } so fragmented WebSocket frames stay buffered safely.
 */
export function parseMqttPackets(input) {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  const packets = [];
  let offset = 0;

  while (offset < buf.length) {
    if (buf.length - offset < 2) break;

    const header = buf[offset];
    const type = (header >>> 4) & 0x0f;
    const flags = header & 0x0f;

    // Decode variable-length remainingLength
    let multiplier = 1;
    let remainingLength = 0;
    let idx = offset + 1;
    let hasLength = false;

    while (idx < buf.length) {
      const encodedByte = buf[idx++];
      remainingLength += (encodedByte & 0x7f) * multiplier;
      if ((encodedByte & 0x80) === 0) {
        hasLength = true;
        break;
      }
      multiplier *= 128;
      if (multiplier > 128 * 128 * 128) {
        // Malformed remaining length — discard buffer cleanly
        return { packets, remainder: new Uint8Array(0) };
      }
    }

    if (!hasLength || buf.length - idx < remainingLength) {
      break; // Wait for remaining bytes
    }

    const bodyStart = idx;
    const bodyEnd = idx + remainingLength;
    const body = buf.subarray(bodyStart, bodyEnd);

    if (type === 2 && body.length >= 2) {
      // CONNACK
      packets.push({
        type: 'connack',
        sessionPresent: Boolean(body[0] & 0x01),
        returnCode: body[1]
      });
    } else if (type === 3 && body.length >= 2) {
      // PUBLISH
      const qos = (flags >>> 1) & 0x03;
      const retain = Boolean(flags & 0x01);
      const topicLen = (body[0] << 8) | body[1];
      let pOffset = 2;
      if (pOffset + topicLen <= body.length) {
        const topic = textDecoder.decode(body.subarray(pOffset, pOffset + topicLen));
        pOffset += topicLen;
        let packetId = null;
        if (qos > 0) {
          if (pOffset + 2 <= body.length) {
            packetId = (body[pOffset] << 8) | body[pOffset + 1];
            pOffset += 2;
          }
        }
        const payload = textDecoder.decode(body.subarray(pOffset));
        packets.push({ type: 'publish', topic, payload, qos, retain, packetId });
      }
    } else if (type === 9 && body.length >= 2) {
      // SUBACK
      const packetId = (body[0] << 8) | body[1];
      const returnCodes = Array.from(body.subarray(2));
      packets.push({ type: 'suback', packetId, returnCodes });
    } else if (type === 13) {
      // PINGRESP
      packets.push({ type: 'pingresp' });
    }

    offset = bodyEnd;
  }

  return {
    packets,
    remainder: offset < buf.length ? buf.slice(offset) : new Uint8Array(0)
  };
}

export class MqttWsClient {
  constructor(
    url,
    {
      clientId,
      keepAlive = 25,
      WebSocketCtor = globalThis.WebSocket,
      onMessage,
      onOpen,
      onClose,
      onError
    } = {}
  ) {
    this.url = url;
    this.clientId = clientId || `pb_${Math.random().toString(36).slice(2, 12)}`;
    this.keepAlive = keepAlive;
    this.WebSocketCtor = WebSocketCtor;
    this.onMessage = onMessage || null;
    this.onOpen = onOpen || null;
    this.onClose = onClose || null;
    this.onError = onError || null;

    this.ws = null;
    this.connected = false;
    this.closedByUser = false;
    this.buffer = new Uint8Array(0);
    this.nextPacketId = 1;
    this.pendingSubAcks = new Map();
    this.pingTimer = null;
    this.lastInboundAt = 0;
    this._connectResolve = null;
    this._connectReject = null;
    this._connectTimer = null;
  }

  get isOpen() {
    return Boolean(this.connected && this.ws && this.ws.readyState === 1);
  }

  connect(timeoutMs = 7000) {
    if (this.closedByUser) {
      return Promise.reject(new Error('Client already closed'));
    }
    if (typeof this.WebSocketCtor !== 'function') {
      return Promise.reject(new Error('WebSocket не поддерживается этим браузером'));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(this._connectTimer);
        this._connectTimer = null;
        this._connectResolve = null;
        this._connectReject = null;
        fn(val);
      };

      this._connectResolve = (v) => done(resolve, v);
      this._connectReject = (e) => done(reject, e);

      this._connectTimer = setTimeout(() => {
        this._forceCloseSocket();
        done(reject, new Error(`Таймаут подключения к ${this.url}`));
      }, timeoutMs);

      let ws;
      try {
        ws = new this.WebSocketCtor(this.url, 'mqtt');
        ws.binaryType = 'arraybuffer';
      } catch (err) {
        done(reject, err);
        return;
      }

      this.ws = ws;

      ws.onopen = () => {
        if (this.closedByUser || this.ws !== ws) {
          this._forceCloseSocket();
          return;
        }
        this.lastInboundAt = Date.now();
        try {
          ws.send(encodeConnect(this.clientId, this.keepAlive));
        } catch (err) {
          done(reject, err);
        }
      };

      ws.onmessage = (ev) => {
        if (this.closedByUser || this.ws !== ws) return;
        this._handleRawEventData(ev?.data);
      };

      ws.onerror = (err) => {
        if (this.ws !== ws) return;
        if (this.onError) this.onError(err);
        if (!settled) {
          done(reject, new Error(`Ошибка WebSocket (${this.url})`));
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        const wasConnected = this.connected;
        this.connected = false;
        this._stopKeepalive();
        this._rejectAllSubs(new Error('Соединение закрыто'));
        if (!settled) {
          done(reject, new Error(`Соединение прервано (${this.url})`));
        }
        if (wasConnected && this.onClose && !this.closedByUser) {
          this.onClose();
        } else if (!wasConnected && this.onClose && !this.closedByUser && settled) {
          this.onClose();
        }
      };
    });
  }

  _handleRawEventData(data) {
    if (!data) return;
    if (data instanceof ArrayBuffer) {
      this._appendBytes(new Uint8Array(data));
    } else if (data instanceof Uint8Array) {
      this._appendBytes(data);
    } else if (ArrayBuffer.isView(data)) {
      this._appendBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    } else if (typeof Blob !== 'undefined' && data instanceof Blob) {
      data
        .arrayBuffer()
        .then((ab) => {
          if (!this.closedByUser) this._appendBytes(new Uint8Array(ab));
        })
        .catch(() => {
          // ignore blob decode error
        });
    }
  }

  _appendBytes(chunk) {
    this.lastInboundAt = Date.now();
    const combined = this.buffer.length === 0 ? chunk : concatBytes([this.buffer, chunk]);
    const { packets, remainder } = parseMqttPackets(combined);
    this.buffer = remainder;

    for (const pkt of packets) {
      if (pkt.type === 'connack') {
        if (pkt.returnCode === 0) {
          this.connected = true;
          this._startKeepalive();
          if (this.onOpen) this.onOpen();
          if (this._connectResolve) this._connectResolve(this);
        } else {
          const err = new Error(`MQTT CONNACK отказано (код ${pkt.returnCode})`);
          this._forceCloseSocket();
          if (this._connectReject) this._connectReject(err);
        }
      } else if (pkt.type === 'suback') {
        const entry = this.pendingSubAcks.get(pkt.packetId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pendingSubAcks.delete(pkt.packetId);
          entry.resolve(pkt.returnCodes);
        }
      } else if (pkt.type === 'publish') {
        if (this.onMessage) this.onMessage(pkt.topic, pkt.payload, pkt);
      }
      // pingresp automatically refreshes lastInboundAt above
    }
  }

  subscribe(topics, timeoutMs = 5000) {
    if (!this.isOpen) {
      return Promise.reject(new Error('WebSocket не подключён'));
    }
    const list = Array.isArray(topics) ? topics : [topics];
    const packetId = this.nextPacketId++;
    if (this.nextPacketId > 0xffff) this.nextPacketId = 1;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSubAcks.delete(packetId);
        reject(new Error('Таймаут подписки на канал'));
      }, timeoutMs);

      this.pendingSubAcks.set(packetId, { resolve, reject, timer });
      try {
        this.ws.send(encodeSubscribe(packetId, list));
      } catch (err) {
        clearTimeout(timer);
        this.pendingSubAcks.delete(packetId);
        reject(err);
      }
    });
  }

  publish(topic, payloadStr, opts = {}) {
    if (!this.isOpen) return false;
    try {
      this.ws.send(encodePublish(topic, payloadStr, opts));
      return true;
    } catch {
      return false;
    }
  }

  _startKeepalive() {
    this._stopKeepalive();
    this.pingTimer = setInterval(() => {
      if (this.closedByUser || !this.ws || this.ws.readyState !== 1) return;
      // Dead-socket watchdog: if nothing arrived for 2x ping interval + grace, force close so reconnect runs
      if (Date.now() - this.lastInboundAt > 32000) {
        this._forceCloseSocket();
        return;
      }
      try {
        this.ws.send(encodePingreq());
      } catch {
        this._forceCloseSocket();
      }
    }, 15000);
  }

  _stopKeepalive() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  _rejectAllSubs(err) {
    for (const [id, entry] of this.pendingSubAcks.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pendingSubAcks.delete(id);
    }
  }

  _forceCloseSocket() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
    }
  }

  close() {
    this.closedByUser = true;
    this.connected = false;
    this._stopKeepalive();
    if (this._connectTimer) {
      clearTimeout(this._connectTimer);
      this._connectTimer = null;
    }
    this._rejectAllSubs(new Error('Соединение закрыто'));
    if (this.ws) {
      try {
        if (this.ws.readyState === 1) {
          this.ws.send(encodeDisconnect());
        }
      } catch {
        // ignore
      }
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
