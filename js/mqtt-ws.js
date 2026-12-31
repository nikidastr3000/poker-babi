/**
 * Minimal zero-dependency MQTT 3.1.1 over WebSocket (WSS) client.
 * Uses pure binary framing with proper UTF-8 byte lengths (safe for Cyrillic & emoji).
 * Hardened for iOS Safari / Android Chrome lock-screen throttling and half-open mobile sockets.
 */
import { makeError } from './i18n.js';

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
  if (len > 0xffff) {
    throw makeError('MQTT_STRING_TOO_LONG', 'MQTT string exceeds 65535 UTF-8 bytes');
  }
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
  if (body.length > 268435455) {
    throw makeError('MQTT_PACKET_TOO_LARGE', 'MQTT packet exceeds maximum size');
  }
  const remLen = Uint8Array.from(encodeRemainingLength(body.length));
  return concatBytes([Uint8Array.of(headerByte), remLen, body]);
}

export function encodeConnect(clientId, keepAliveSec = 20) {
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

export function encodePuback(packetId) {
  return Uint8Array.of(0x40, 0x02, (packetId >>> 8) & 0xff, packetId & 0xff);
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
        return { packets, remainder: new Uint8Array(0) };
      }
    }

    if (!hasLength || buf.length - idx < remainingLength) {
      break;
    }

    const bodyStart = idx;
    const bodyEnd = idx + remainingLength;
    const body = buf.subarray(bodyStart, bodyEnd);

    if (type === 2 && body.length >= 2) {
      packets.push({
        type: 'connack',
        sessionPresent: Boolean(body[0] & 0x01),
        returnCode: body[1]
      });
    } else if (type === 3 && body.length >= 2) {
      const qos = (flags >>> 1) & 0x03;
      const retain = Boolean(flags & 0x01);
      const topicLen = (body[0] << 8) | body[1];
      let pOffset = 2;
      if (pOffset + topicLen <= body.length) {
        const topic = textDecoder.decode(body.subarray(pOffset, pOffset + topicLen));
        pOffset += topicLen;
        let packetId = null;
        if (qos > 0) {
          if (pOffset + 2 > body.length) {
            offset = bodyEnd;
            continue;
          }
          packetId = (body[pOffset] << 8) | body[pOffset + 1];
          pOffset += 2;
        }
        const payload = textDecoder.decode(body.subarray(pOffset));
        packets.push({ type: 'publish', topic, payload, qos, retain, packetId });
      }
    } else if (type === 9 && body.length >= 2) {
      const packetId = (body[0] << 8) | body[1];
      const returnCodes = Array.from(body.subarray(2));
      packets.push({ type: 'suback', packetId, returnCodes });
    } else if (type === 13) {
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
      keepAlive = 20,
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
    this._pongDeadline = 0;
    this._pongTimer = null;
    this._connectResolve = null;
    this._connectReject = null;
    this._connectTimer = null;
    this._blobChain = Promise.resolve();
  }

  get isOpen() {
    return Boolean(this.connected && this.ws && this.ws.readyState === 1);
  }

  connect(timeoutMs = 7000) {
    if (this.closedByUser) {
      return Promise.reject(makeError('CONN_CLOSED', 'Соединение закрыто'));
    }
    if (typeof this.WebSocketCtor !== 'function') {
      return Promise.reject(makeError('WS_UNSUPPORTED', 'WebSocket не поддерживается этим браузером'));
    }

    // Tear down any previous socket/timer cleanly before re-connecting
    if (this.ws) {
      this._detachAndCloseWs(this.ws, false);
      this.ws = null;
    }
    this.buffer = new Uint8Array(0);
    this._pongDeadline = 0;

    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        if (this._connectTimer) {
          clearTimeout(this._connectTimer);
          this._connectTimer = null;
        }
        this._connectResolve = null;
        this._connectReject = null;
        fn(val);
      };

      this._connectResolve = (v) => done(resolve, v);
      this._connectReject = (e) => done(reject, e);

      this._connectTimer = setTimeout(() => {
        this._forceCloseSocket(makeError('MQTT_TIMEOUT', `Таймаут подключения к ${this.url}`));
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
          this._detachAndCloseWs(ws, false);
          return;
        }
        this.lastInboundAt = Date.now();
        try {
          ws.send(encodeConnect(this.clientId, this.keepAlive));
        } catch (err) {
          this._forceCloseSocket(err);
        }
      };

      ws.onmessage = (ev) => {
        if (this.closedByUser || this.ws !== ws) return;
        this._handleRawEventData(ev?.data, ws);
      };

      ws.onerror = (err) => {
        if (this.ws !== ws) return;
        if (this.onError) this.onError(err);
        if (!settled) {
          done(reject, makeError('CONN_CLOSED', `Ошибка WebSocket (${this.url})`));
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        const wasConnected = this.connected;
        this.connected = false;
        this.ws = null;
        this._stopKeepalive();
        this._rejectAllSubs(makeError('CONN_CLOSED', 'Соединение закрыто'));
        if (!settled) {
          done(reject, makeError('CONN_CLOSED', `Соединение прервано (${this.url})`));
        }
        if (wasConnected && this.onClose && !this.closedByUser) {
          this.onClose();
        }
      };
    });
  }

  _handleRawEventData(data, ws) {
    if (!data) return;
    if (data instanceof ArrayBuffer) {
      this._appendBytes(new Uint8Array(data));
    } else if (data instanceof Uint8Array) {
      this._appendBytes(data);
    } else if (ArrayBuffer.isView(data)) {
      this._appendBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    } else if (typeof Blob !== 'undefined' && data instanceof Blob) {
      // Serialize Blob reads in FIFO order so fragmented frames never reorder
      this._blobChain = this._blobChain
        .then(() => data.arrayBuffer())
        .then((ab) => {
          if (!this.closedByUser && this.ws === ws) {
            this._appendBytes(new Uint8Array(ab));
          }
        })
        .catch(() => {
          // ignore blob decode error
        });
    }
  }

  _appendBytes(chunk) {
    this.lastInboundAt = Date.now();
    this._pongDeadline = 0;
    if (this._pongTimer) {
      clearTimeout(this._pongTimer);
      this._pongTimer = null;
    }

    const combined = this.buffer.length === 0 ? chunk : concatBytes([this.buffer, chunk]);
    const { packets, remainder } = parseMqttPackets(combined);
    this.buffer = remainder;

    for (const pkt of packets) {
      if (this.closedByUser) break;
      if (pkt.type === 'connack') {
        if (pkt.returnCode === 0) {
          this.connected = true;
          this._startKeepalive();
          if (this.onOpen) this.onOpen();
          if (this._connectResolve) this._connectResolve(this);
        } else {
          const err = makeError('MQTT_CONNACK', `MQTT CONNACK отказано (код ${pkt.returnCode})`, {
            code: pkt.returnCode
          });
          this._forceCloseSocket(err);
          break;
        }
      } else if (pkt.type === 'suback') {
        const entry = this.pendingSubAcks.get(pkt.packetId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pendingSubAcks.delete(pkt.packetId);
          const rejected = Array.isArray(pkt.returnCodes) && pkt.returnCodes.some((c) => c === 0x80);
          if (rejected) {
            entry.reject(makeError('MQTT_SUB_REJECTED', 'Сервер отклонил подписку на канал'));
          } else {
            entry.resolve(pkt.returnCodes);
          }
        }
      } else if (pkt.type === 'publish') {
        if (pkt.qos === 1 && pkt.packetId !== null && this.ws && this.ws.readyState === 1) {
          try {
            this.ws.send(encodePuback(pkt.packetId));
          } catch {
            // ignore
          }
        }
        if (this.onMessage) this.onMessage(pkt.topic, pkt.payload, pkt);
        if (this.closedByUser) break;
      }
    }
  }

  subscribe(topics, timeoutMs = 5000) {
    if (!this.isOpen) {
      return Promise.reject(makeError('CONN_CLOSED', 'WebSocket не подключён'));
    }
    const list = Array.isArray(topics) ? topics : [topics];
    const packetId = this.nextPacketId++;
    if (this.nextPacketId > 0xffff) this.nextPacketId = 1;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSubAcks.delete(packetId);
        reject(makeError('MQTT_SUB_TIMEOUT', 'Таймаут подписки на канал'));
      }, timeoutMs);

      this.pendingSubAcks.set(packetId, { resolve, reject, timer });
      try {
        this.ws.send(encodeSubscribe(packetId, list));
      } catch (err) {
        clearTimeout(timer);
        this.pendingSubAcks.delete(packetId);
        this._forceCloseSocket(err);
        reject(err);
      }
    });
  }

  publish(topic, payloadStr, opts = {}) {
    if (!this.isOpen) return false;
    try {
      this.ws.send(encodePublish(topic, payloadStr, opts));
      return true;
    } catch (err) {
      this._forceCloseSocket(err);
      return false;
    }
  }

  /**
   * Immediately send a PINGREQ and arm a fast dead-socket deadline (used on tab wake-up / reconnectNow).
   */
  pingNow(pongTimeoutMs = 4500) {
    if (this.closedByUser || !this.ws || this.ws.readyState !== 1) return false;
    if (this._pongDeadline && Date.now() > this._pongDeadline) {
      this._forceCloseSocket();
      return false;
    }
    try {
      this.ws.send(encodePingreq());
      if (!this._pongDeadline) {
        this._pongDeadline = Date.now() + pongTimeoutMs;
      }
      if (!this._pongTimer) {
        this._pongTimer = setTimeout(() => {
          this._pongTimer = null;
          if (!this.closedByUser && this._pongDeadline && Date.now() >= this._pongDeadline) {
            this._forceCloseSocket();
          }
        }, pongTimeoutMs + 50);
      }
      return true;
    } catch (err) {
      this._forceCloseSocket(err);
      return false;
    }
  }

  _startKeepalive() {
    this._stopKeepalive();
    const pingEveryMs = Math.max(8000, this.keepAlive * 500);
    this.pingTimer = setInterval(() => {
      if (this.closedByUser || !this.ws || this.ws.readyState !== 1) return;
      const now = Date.now();
      if (this._pongDeadline && now > this._pongDeadline) {
        this._forceCloseSocket();
        return;
      }
      if (!this._pongDeadline && now - this.lastInboundAt >= pingEveryMs) {
        this.pingNow(4500);
      }
    }, 4000);
  }

  _stopKeepalive() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this._pongTimer) {
      clearTimeout(this._pongTimer);
      this._pongTimer = null;
    }
    this._pongDeadline = 0;
  }

  _rejectAllSubs(err) {
    for (const [id, entry] of this.pendingSubAcks.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pendingSubAcks.delete(id);
    }
  }

  _detachAndCloseWs(ws, sendDisconnect = false) {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    if (sendDisconnect && ws.readyState === 1) {
      try {
        ws.send(encodeDisconnect());
      } catch {
        // ignore
      }
    }
    try {
      ws.close();
    } catch {
      // ignore
    }
  }

  _forceCloseSocket(err = makeError('CONN_CLOSED', 'Соединение закрыто')) {
    const wasConnected = this.connected;
    const oldWs = this.ws;
    this.connected = false;
    this.ws = null;
    this.buffer = new Uint8Array(0);
    this._stopKeepalive();
    if (this._connectTimer) {
      clearTimeout(this._connectTimer);
      this._connectTimer = null;
    }
    if (oldWs) {
      this._detachAndCloseWs(oldWs, false);
    }
    this._rejectAllSubs(err);
    if (this._connectReject) {
      this._connectReject(err);
    }
    if (wasConnected && this.onClose && !this.closedByUser) {
      this.onClose();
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
    const err = makeError('CONN_CLOSED', 'Соединение закрыто');
    this._rejectAllSubs(err);
    if (this._connectReject) {
      this._connectReject(err);
    }
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      this._detachAndCloseWs(oldWs, true);
    }
    this.buffer = new Uint8Array(0);
  }
}
