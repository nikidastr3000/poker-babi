import {
  createRoomData,
  generateRoomCode,
  normalizeRoom,
  rebindPlayerUid
} from './engine.js';
import { executeRoomCommand } from './commands.js';
import { MqttWsClient } from './mqtt-ws.js';

export const RELAY_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt'
];

const TOPIC_PREFIX = 'pbabi/v2/r/';
const P2P_UID_KEY = 'poker_babi_p2p_uid_v1';
const HOST_ROOM_PREFIX = 'poker_babi_host_room_v1_';
const PRESENCE_INTERVAL_MS = 15000;
const PRESENCE_STALE_MS = 35000;
const RECLAIM_ACTIVE_WINDOW_MS = 12000;
const MAX_SEEN_REQS = 120;

// In-memory fallback for Safari Private Mode & restricted Telegram/WhatsApp WebViews
const memoryStore = new Map();

function safeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryStore.has(key) ? memoryStore.get(key) : null;
  }
}

function safeSet(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    memoryStore.set(key, String(val));
  }
}

function safeRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    memoryStore.delete(key);
  }
}

function sanitize(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function randomId(prefix = 'id', len = 8) {
  return `${prefix}_${Math.random().toString(36).slice(2, 2 + len)}`;
}

export function stripHistoryForBroadcast(room) {
  if (!room) return null;
  const copy = sanitize(room);
  copy.historyCount = Array.isArray(room.history) ? room.history.length : room.historyCount || 0;
  copy.history = [];
  return copy;
}

export function getOrCreateP2PUid() {
  let uid = safeGet(P2P_UID_KEY);
  if (!uid) {
    uid = 'u_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-3);
    safeSet(P2P_UID_KEY, uid);
  }
  return uid;
}

export function getSavedHostRoom(code) {
  if (!code) return null;
  try {
    const raw = safeGet(HOST_ROOM_PREFIX + code.toUpperCase());
    return raw ? normalizeRoom(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveHostRoom(code, room) {
  try {
    safeSet(HOST_ROOM_PREFIX + code.toUpperCase(), JSON.stringify(sanitize(room)));
  } catch {
    // ignore quota errors
  }
}

export function clearSavedHostRoom(code) {
  if (!code) return;
  safeRemove(HOST_ROOM_PREFIX + code.toUpperCase());
}

function roomTopics(code, uid = null) {
  const base = `${TOPIC_PREFIX}${code.toUpperCase()}`;
  return {
    state: `${base}/state`,
    cmd: `${base}/cmd`,
    presence: `${base}/presence`,
    ackPrefix: `${base}/ack/`,
    myAck: uid ? `${base}/ack/${uid}` : null
  };
}

function makeReclaimError(message) {
  const err = new Error(message);
  err.code = 'NAME_IN_USE';
  return err;
}

/**
 * Zero-setup, cross-browser multiplayer backend using active-active dual MQTT-over-WSS relays.
 * - Eliminates WebRTC STUN/CGNAT/TURN failures on 4G/5G cellular, iCloud Private Relay, VPNs, and WebViews.
 * - Host phone remains authoritative (saves full room + Undo history locally).
 * - Deduplicates commands arriving over both brokers via `seenReqIds`.
 * - Broadcasts compact state with `history` stripped for instant mobile responsiveness.
 */
export class P2PBackend {
  constructor(options = {}) {
    this.mode = 'p2p';
    this.brokers = Array.isArray(options.brokers) && options.brokers.length > 0
      ? options.brokers.slice()
      : RELAY_BROKERS.slice();
    this.WebSocketCtor = options.WebSocketCtor || globalThis.WebSocket;
    this.uid = options.uid || getOrCreateP2PUid();
    this.role = null; // 'host' | 'guest'
    this.roomCode = null;
    this.roomId = null;
    this.room = null;
    this.destroyed = false;

    // Active-active broker slots: url -> { url, client, open, retryCount, retryTimer, connecting }
    this.brokerSlots = new Map();

    // Host fields
    this.seenReqIds = new Map(); // reqId -> ackObj
    this.guestLastSeen = new Map(); // uid -> timestamp
    this.presencePruneTimer = null;
    this.wakeLock = null;

    // Guest fields
    this.guestName = '';
    this.pendingReqs = new Map(); // reqId -> { resolve, reject, timer, retryTimers }
    this.presenceTimer = null;
    this.lastRoomUpdatedAt = 0;

    // Listeners
    this.stateCb = null;
    this.statusCb = null;
    this.closedCb = null;
    this.status = { state: 'idle', label: '', peersOnline: 0, wakeLocked: false, brokersOnline: 0 };

    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
    this._onOnline = this._handleOnline.bind(this);
    this._onBeforeUnload = this._handleBeforeUnload.bind(this);
    this._listenersAttached = false;
  }

  getUid() {
    return this.uid;
  }

  getStatus() {
    return { ...this.status };
  }

  onState(cb) {
    this.stateCb = cb;
  }

  onStatus(cb) {
    this.statusCb = cb;
  }

  onClosed(cb) {
    this.closedCb = cb;
  }

  _setStatus(patch) {
    const next = { ...this.status, ...patch };
    const changed =
      next.state !== this.status.state ||
      next.label !== this.status.label ||
      next.peersOnline !== this.status.peersOnline ||
      next.wakeLocked !== this.status.wakeLocked ||
      next.brokersOnline !== this.status.brokersOnline;
    this.status = next;
    if (changed && this.statusCb) this.statusCb(this.getStatus());
  }

  _emitState(room) {
    this.room = room ? normalizeRoom(room) : null;
    if (this.room && typeof this.room.updatedAt === 'number') {
      this.lastRoomUpdatedAt = Math.max(this.lastRoomUpdatedAt, this.room.updatedAt);
    }
    if (this.stateCb) this.stateCb(this.room);
  }

  _attachWindowListeners() {
    if (this._listenersAttached || typeof document === 'undefined' || typeof window === 'undefined') return;
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    window.addEventListener('online', this._onOnline);
    window.addEventListener('beforeunload', this._onBeforeUnload);
    this._listenersAttached = true;
  }

  _detachWindowListeners() {
    if (!this._listenersAttached || typeof document === 'undefined' || typeof window === 'undefined') return;
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    window.removeEventListener('online', this._onOnline);
    window.removeEventListener('beforeunload', this._onBeforeUnload);
    this._listenersAttached = false;
  }

  _handleBeforeUnload() {
    if (this.role === 'host' && this.roomCode && this.room) {
      saveHostRoom(this.roomCode, this.room);
    }
  }

  async _acquireWakeLock() {
    if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof document === 'undefined' || document.visibilityState !== 'visible') {
      return;
    }
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this._setStatus({ wakeLocked: true });
      this.wakeLock.addEventListener('release', () => {
        this._setStatus({ wakeLocked: false });
      });
    } catch {
      this._setStatus({ wakeLocked: false });
    }
  }

  async _releaseWakeLock() {
    if (this.wakeLock) {
      try {
        await this.wakeLock.release();
      } catch {
        // ignore
      }
      this.wakeLock = null;
      this._setStatus({ wakeLocked: false });
    }
  }

  _handleVisibilityChange() {
    if (this.destroyed || typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (this.role === 'host') {
      this._acquireWakeLock();
    }
    this._ensureAllBrokersConnected(true);
    if (this.role === 'guest' && this._openBrokerCount() > 0) {
      this._publishPresence();
    }
  }

  _handleOnline() {
    if (this.destroyed) return;
    this._ensureAllBrokersConnected(true);
  }

  async reconnectNow() {
    if (this.destroyed || !this.roomCode) return;
    this._setStatus({ state: 'reconnecting', label: 'Переподключаемся…' });
    for (const slot of this.brokerSlots.values()) {
      if (slot.retryTimer) {
        clearTimeout(slot.retryTimer);
        slot.retryTimer = null;
      }
      slot.retryCount = 0;
      if (!slot.open && !slot.connecting) {
        this._connectBrokerSlot(slot);
      }
    }
    await this._waitForAnyOpenBroker(6000);
    if (this.role === 'host' && this.room) {
      this._broadcastState();
    } else if (this.role === 'guest') {
      this._publishPresence();
      try {
        const room = await this._sendGuestHello({ forceReclaim: false, timeoutMs: 6000 });
        this._emitState(room);
      } catch {
        // leave current state visible while background retries continue
      }
    }
  }

  // ==================== BROKER POOL MANAGEMENT ====================

  _openBrokerCount() {
    let n = 0;
    for (const slot of this.brokerSlots.values()) {
      if (slot.open && slot.client?.isOpen) n++;
    }
    return n;
  }

  _initBrokerSlots() {
    this.brokerSlots.clear();
    for (const url of this.brokers) {
      this.brokerSlots.set(url, {
        url,
        client: null,
        open: false,
        connecting: false,
        retryCount: 0,
        retryTimer: null
      });
    }
  }

  _topicsForCurrentRole() {
    const t = roomTopics(this.roomCode, this.uid);
    if (this.role === 'host') {
      return [t.cmd, t.presence];
    }
    return [t.state, t.myAck];
  }

  _connectBrokerSlot(slot) {
    if (this.destroyed || slot.connecting || slot.open) return Promise.reject(new Error('skipped'));
    slot.connecting = true;

    if (slot.client) {
      try {
        slot.client.close();
      } catch {
        // ignore
      }
      slot.client = null;
    }

    const clientId = `${this.role === 'host' ? 'h' : 'g'}_${this.roomCode}_${this.uid.slice(-6)}_${Math.random().toString(36).slice(2, 6)}`;
    const client = new MqttWsClient(slot.url, {
      clientId,
      WebSocketCtor: this.WebSocketCtor,
      onMessage: (topic, payload) => {
        if (this.destroyed) return;
        this._handleRelayMessage(topic, payload);
      },
      onClose: () => {
        if (slot.client !== client) return;
        slot.open = false;
        slot.connecting = false;
        slot.client = null;
        this._updateConnectionStatus();
        if (!this.destroyed) {
          this._scheduleBrokerReconnect(slot);
        }
      }
    });

    slot.client = client;

    return client
      .connect(7000)
      .then(() => client.subscribe(this._topicsForCurrentRole(), 5000))
      .then(() => {
        if (this.destroyed || slot.client !== client) {
          client.close();
          throw new Error('destroyed');
        }
        slot.open = true;
        slot.connecting = false;
        slot.retryCount = 0;

        // Re-sync immediately when a broker comes online
        if (this.role === 'host' && this.room) {
          this._publishStateToClient(client);
        } else if (this.role === 'guest') {
          this._publishPresenceToClient(client);
        }

        this._updateConnectionStatus();
        return slot;
      })
      .catch((err) => {
        if (slot.client === client) {
          client.close();
          slot.client = null;
        }
        slot.open = false;
        slot.connecting = false;
        this._updateConnectionStatus();
        if (!this.destroyed) {
          this._scheduleBrokerReconnect(slot);
        }
        throw err;
      });
  }

  _scheduleBrokerReconnect(slot) {
    if (this.destroyed || slot.retryTimer || slot.open) return;
    const delay = Math.min(6000, 1200 * Math.pow(1.6, Math.min(slot.retryCount, 4)));
    slot.retryCount++;
    slot.retryTimer = setTimeout(() => {
      slot.retryTimer = null;
      if (!this.destroyed && !slot.open && !slot.connecting) {
        this._connectBrokerSlot(slot).catch(() => {
          // retry already scheduled in catch
        });
      }
    }, delay);
  }

  _ensureAllBrokersConnected(immediate = false) {
    for (const slot of this.brokerSlots.values()) {
      if (!slot.open && !slot.connecting) {
        if (immediate && slot.retryTimer) {
          clearTimeout(slot.retryTimer);
          slot.retryTimer = null;
          slot.retryCount = 0;
        }
        if (!slot.retryTimer) {
          this._connectBrokerSlot(slot).catch(() => {
            // retry scheduled automatically
          });
        }
      }
    }
  }

  async _connectFirstAvailableBroker(timeoutMs = 10000) {
    const slots = Array.from(this.brokerSlots.values());
    if (slots.length === 0) {
      throw new Error('Не настроены серверы подключения');
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let failed = 0;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Не удалось подключиться к серверу стола — проверьте интернет и попробуйте снова'));
      }, timeoutMs);

      for (const slot of slots) {
        this._connectBrokerSlot(slot)
          .then((openedSlot) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(openedSlot);
          })
          .catch(() => {
            failed++;
            if (!settled && failed === slots.length) {
              settled = true;
              clearTimeout(timer);
              reject(new Error('Сервер стола недоступен — проверьте интернет (или выберите режим «Один телефон»)'));
            }
          });
      }
    });
  }

  _waitForAnyOpenBroker(timeoutMs = 3500) {
    if (this._openBrokerCount() > 0) return Promise.resolve();
    this._ensureAllBrokersConnected(true);
    return new Promise((resolve) => {
      const start = Date.now();
      const iv = setInterval(() => {
        if (this.destroyed || this._openBrokerCount() > 0 || Date.now() - start >= timeoutMs) {
          clearInterval(iv);
          resolve();
        }
      }, 150);
    });
  }

  _publishAll(topic, payloadStr, opts = {}) {
    let sent = 0;
    for (const slot of this.brokerSlots.values()) {
      if (slot.open && slot.client?.publish(topic, payloadStr, opts)) {
        sent++;
      }
    }
    return sent;
  }

  _updateConnectionStatus() {
    const online = this._openBrokerCount();
    if (this.destroyed) return;

    if (online === 0) {
      if (this.room) {
        this._setStatus({ state: 'reconnecting', label: 'Переподключаемся…', brokersOnline: 0 });
      }
      return;
    }

    if (this.role === 'host') {
      const peersOnline = this._countOnlineGuests();
      const label = peersOnline > 0 ? `Онлайн: +${peersOnline}` : 'Стол открыт';
      this._setStatus({ state: 'connected', label, peersOnline, brokersOnline: online });
    } else if (this.role === 'guest') {
      this._setStatus({ state: 'connected', label: 'Подключено', brokersOnline: online });
    }
  }

  _countOnlineGuests() {
    const now = Date.now();
    let count = 0;
    for (const [uid, ts] of this.guestLastSeen.entries()) {
      if (now - ts > PRESENCE_STALE_MS) {
        this.guestLastSeen.delete(uid);
      } else if (uid !== this.uid) {
        count++;
      }
    }
    return count;
  }

  _startHostPresencePruner() {
    if (this.presencePruneTimer) clearInterval(this.presencePruneTimer);
    this.presencePruneTimer = setInterval(() => {
      if (this.destroyed || this.role !== 'host') return;
      this._updateConnectionStatus();
    }, 10000);
  }

  // ==================== HOST LIFECYCLE ====================

  async createRoom(hostName) {
    this.role = 'host';
    this.roomCode = generateRoomCode();
    this.roomId = randomId('rm', 10);
    this.room = createRoomData(this.roomCode, this.uid, hostName);
    this.lastRoomUpdatedAt = this.room.updatedAt;
    saveHostRoom(this.roomCode, this.room);

    this._setStatus({ state: 'connecting', label: 'Открываем стол…', peersOnline: 0 });
    this._initBrokerSlots();
    this._attachWindowListeners();

    try {
      await this._connectFirstAvailableBroker(10000);
    } catch (err) {
      clearSavedHostRoom(this.roomCode);
      this.destroy();
      throw err;
    }

    this._acquireWakeLock();
    this._startHostPresencePruner();
    this._broadcastState();
    this._updateConnectionStatus();
    this._emitState(this.room);
    return this.room;
  }

  async resumeHostRoom(code) {
    const upper = code.toUpperCase();
    const saved = getSavedHostRoom(upper);
    if (!saved) {
      throw new Error(`Сохранённая комната ${upper} не найдена на этом устройстве`);
    }
    if (saved.hostUid !== this.uid) {
      this.uid = saved.hostUid;
    }

    this.role = 'host';
    this.roomCode = upper;
    this.roomId = saved.roomId || `rm_${upper}_${saved.createdAt || Date.now()}`;
    this.room = saved;
    this.lastRoomUpdatedAt = saved.updatedAt || Date.now();

    this._setStatus({ state: 'connecting', label: 'Восстанавливаем стол…', peersOnline: 0 });
    this._initBrokerSlots();
    this._attachWindowListeners();

    try {
      await this._connectFirstAvailableBroker(10000);
    } catch (err) {
      this.destroy();
      throw err;
    }

    this._acquireWakeLock();
    this._startHostPresencePruner();
    this._broadcastState();
    this._updateConnectionStatus();
    this._emitState(saved);
    return saved;
  }

  _buildStateEnvelope() {
    return JSON.stringify({
      roomId: this.roomId,
      updatedAt: this.room.updatedAt,
      closed: false,
      room: stripHistoryForBroadcast(this.room)
    });
  }

  _publishStateToClient(client) {
    if (!this.room || !client?.isOpen) return;
    const t = roomTopics(this.roomCode);
    client.publish(t.state, this._buildStateEnvelope(), { retain: true });
  }

  _broadcastState() {
    if (!this.room) return;
    const t = roomTopics(this.roomCode);
    this._publishAll(t.state, this._buildStateEnvelope(), { retain: true });
  }

  _rememberAck(reqId, ackObj) {
    this.seenReqIds.set(reqId, ackObj);
    if (this.seenReqIds.size > MAX_SEEN_REQS) {
      const oldestKey = this.seenReqIds.keys().next().value;
      this.seenReqIds.delete(oldestKey);
    }
  }

  _sendHostAck(uid, ackObj) {
    if (!uid) return;
    const t = roomTopics(this.roomCode, uid);
    this._publishAll(t.myAck, JSON.stringify(ackObj), { retain: false });
  }

  _handleRelayMessage(topic, payloadStr) {
    if (!payloadStr) return; // Empty retained clear message
    let msg;
    try {
      msg = JSON.parse(payloadStr);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    const t = roomTopics(this.roomCode, this.uid);

    if (this.role === 'host') {
      if (topic === t.presence) {
        if (msg.uid && msg.uid !== this.uid) {
          this.guestLastSeen.set(msg.uid, Date.now());
          this._updateConnectionStatus();
        }
        return;
      }
      if (topic === t.cmd) {
        this._handleHostCommand(msg);
      }
      return;
    }

    // Guest messages
    if (topic === t.state) {
      if (msg.closed) {
        if (!this.roomId || msg.roomId === this.roomId) {
          this.destroy();
          if (this.closedCb) this.closedCb('Ведущий закрыл стол');
        }
        return;
      }
      if (msg.room) {
        const incoming = normalizeRoom(msg.room);
        if (this.roomId && msg.roomId && msg.roomId !== this.roomId) {
          // New room created with same 4-letter code
          this.lastRoomUpdatedAt = 0;
        }
        if (msg.roomId) this.roomId = msg.roomId;
        if (!this.room || (incoming.updatedAt || 0) >= this.lastRoomUpdatedAt) {
          this._emitState(incoming);
        }
      }
      return;
    }

    if (topic === t.myAck && msg.reqId) {
      const pending = this.pendingReqs.get(msg.reqId);
      if (pending) {
        this._clearPendingReq(msg.reqId);
        if (msg.room) {
          const incoming = normalizeRoom(msg.room);
          if ((incoming.updatedAt || 0) >= this.lastRoomUpdatedAt) {
            this._emitState(incoming);
          }
        }
        if (msg.ok) {
          pending.resolve(msg);
        } else {
          const err = new Error(msg.error || 'Действие не выполнено');
          if (msg.code) err.code = msg.code;
          pending.reject(err);
        }
      }
    }
  }

  _handleHostCommand(msg) {
    const { reqId, type, uid, name, command, payload, forceReclaim } = msg;
    if (!reqId || !uid) return;

    // Deduplicate identical requests received across multiple brokers
    if (this.seenReqIds.has(reqId)) {
      this._sendHostAck(uid, this.seenReqIds.get(reqId));
      return;
    }

    if (uid !== this.uid) {
      this.guestLastSeen.set(uid, Date.now());
      this._updateConnectionStatus();
    }

    if (type === 'hello') {
      try {
        const existingByUid = this.room.state.players.find((p) => p.uid === uid);
        if (existingByUid) {
          const ack = { reqId, ok: true, room: stripHistoryForBroadcast(this.room) };
          this._rememberAck(reqId, ack);
          this._sendHostAck(uid, ack);
          return;
        }

        const cleanName = String(name || '').trim();
        const existingByName = this.room.state.players.find(
          (p) => p.name.toLowerCase() === cleanName.toLowerCase()
        );

        if (existingByName && existingByName.uid !== this.room.hostUid) {
          const lastSeen = this.guestLastSeen.get(existingByName.uid) || 0;
          const isRecentlyActive = Date.now() - lastSeen < RECLAIM_ACTIVE_WINDOW_MS;
          if (!isRecentlyActive || forceReclaim) {
            this.room = rebindPlayerUid(this.room, existingByName.uid, uid);
            this.guestLastSeen.delete(existingByName.uid);
            this.guestLastSeen.set(uid, Date.now());
            saveHostRoom(this.roomCode, this.room);
            this._emitState(this.room);
            this._broadcastState();
            const ack = {
              reqId,
              ok: true,
              reclaimed: true,
              room: stripHistoryForBroadcast(this.room)
            };
            this._rememberAck(reqId, ack);
            this._sendHostAck(uid, ack);
            return;
          }
          const ack = {
            reqId,
            ok: false,
            code: 'NAME_IN_USE',
            error: `Игрок «${existingByName.name}» уже за столом. Если это вы (из другого браузера) — нажмите «Занять своё место».`
          };
          this._rememberAck(reqId, ack);
          this._sendHostAck(uid, ack);
          return;
        }

        this.room = executeRoomCommand(this.room, uid, 'join', { name: cleanName });
        saveHostRoom(this.roomCode, this.room);
        this._emitState(this.room);
        this._broadcastState();
        const ack = { reqId, ok: true, room: stripHistoryForBroadcast(this.room) };
        this._rememberAck(reqId, ack);
        this._sendHostAck(uid, ack);
      } catch (err) {
        const ack = { reqId, ok: false, error: err?.message || 'Не удалось войти за стол' };
        this._rememberAck(reqId, ack);
        this._sendHostAck(uid, ack);
      }
      return;
    }

    if (type === 'cmd') {
      try {
        this.room = executeRoomCommand(this.room, uid, command, payload || {});
        saveHostRoom(this.roomCode, this.room);
        this._emitState(this.room);
        this._broadcastState();
        const ack = { reqId, ok: true, room: stripHistoryForBroadcast(this.room) };
        this._rememberAck(reqId, ack);
        this._sendHostAck(uid, ack);
      } catch (err) {
        const ack = { reqId, ok: false, error: err?.message || 'Действие отклонено' };
        this._rememberAck(reqId, ack);
        this._sendHostAck(uid, ack);
      }
    }
  }

  // ==================== GUEST LIFECYCLE ====================

  async joinRoom(code, playerName, { forceReclaim = false } = {}) {
    const upper = code.trim().toUpperCase();
    this.role = 'guest';
    this.roomCode = upper;
    this.guestName = String(playerName || '').trim();
    this.lastRoomUpdatedAt = 0;

    this._setStatus({ state: 'connecting', label: 'Подключаемся к столу…' });
    this._initBrokerSlots();
    this._attachWindowListeners();

    try {
      await this._connectFirstAvailableBroker(10000);
      const room = await this._sendGuestHello({ forceReclaim, timeoutMs: 11000 });
      this._startGuestPresenceLoop();
      this._updateConnectionStatus();
      this._emitState(room);
      return room;
    } catch (err) {
      this.destroy();
      throw err;
    }
  }

  async _sendGuestHello({ forceReclaim = false, timeoutMs = 11000 } = {}) {
    const reqId = randomId('hi', 10);
    const ack = await this._sendGuestRequestWithRetry(
      reqId,
      { type: 'hello', uid: this.uid, name: this.guestName, forceReclaim: Boolean(forceReclaim) },
      {
        timeoutMs,
        retryDelays: [2200, 4800, 7500],
        timeoutError: `Ведущий комнаты ${this.roomCode} не отвечает. Проверьте код и что у ведущего открыт сайт.`
      }
    );
    return normalizeRoom(ack.room);
  }

  _clearPendingReq(reqId) {
    const entry = this.pendingReqs.get(reqId);
    if (!entry) return;
    clearTimeout(entry.timer);
    for (const rt of entry.retryTimers) clearTimeout(rt);
    this.pendingReqs.delete(reqId);
  }

  _sendGuestRequestWithRetry(reqId, body, { timeoutMs = 9000, retryDelays = [2500], timeoutError } = {}) {
    const t = roomTopics(this.roomCode);
    const envelope = JSON.stringify({ ...body, reqId });

    return new Promise((resolve, reject) => {
      const retryTimers = [];
      const timer = setTimeout(() => {
        this._clearPendingReq(reqId);
        reject(new Error(timeoutError || 'Ведущий не ответил вовремя — попробуйте ещё раз'));
      }, timeoutMs);

      this.pendingReqs.set(reqId, { resolve, reject, timer, retryTimers });

      const sentNow = this._publishAll(t.cmd, envelope, { retain: false });
      if (sentNow === 0) {
        // Schedule quick retry once a broker connects
        retryTimers.push(
          setTimeout(() => {
            if (this.pendingReqs.has(reqId)) {
              this._publishAll(t.cmd, envelope, { retain: false });
            }
          }, 800)
        );
      }

      for (const delay of retryDelays) {
        retryTimers.push(
          setTimeout(() => {
            if (this.pendingReqs.has(reqId)) {
              this._publishAll(t.cmd, envelope, { retain: false });
            }
          }, delay)
        );
      }
    });
  }

  _rejectAllPending(err) {
    for (const reqId of Array.from(this.pendingReqs.keys())) {
      const entry = this.pendingReqs.get(reqId);
      if (!entry) continue;
      this._clearPendingReq(reqId);
      entry.reject(err);
    }
  }

  _publishPresenceToClient(client) {
    if (!this.roomCode || !client?.isOpen) return;
    const t = roomTopics(this.roomCode);
    client.publish(t.presence, JSON.stringify({ uid: this.uid, ts: Date.now() }), { retain: false });
  }

  _publishPresence() {
    if (!this.roomCode) return;
    const t = roomTopics(this.roomCode);
    this._publishAll(t.presence, JSON.stringify({ uid: this.uid, ts: Date.now() }), { retain: false });
  }

  _startGuestPresenceLoop() {
    if (this.presenceTimer) clearInterval(this.presenceTimer);
    this._publishPresence();
    this.presenceTimer = setInterval(() => {
      if (this.destroyed || this.role !== 'guest') return;
      this._publishPresence();
    }, PRESENCE_INTERVAL_MS);
  }

  // ==================== SHARED DISPATCH & CLEANUP ====================

  async dispatch(command, payload = {}) {
    if (this.role === 'host') {
      this.room = executeRoomCommand(this.room, this.uid, command, payload);
      saveHostRoom(this.roomCode, this.room);
      this._emitState(this.room);
      this._broadcastState();
      return this.room;
    }

    if (this.role === 'guest') {
      if (this._openBrokerCount() === 0) {
        await this._waitForAnyOpenBroker(3500);
      }
      if (this._openBrokerCount() === 0) {
        throw new Error('Нет связи — переподключаемся, повторите через пару секунд');
      }
      const reqId = randomId('c', 10);
      await this._sendGuestRequestWithRetry(
        reqId,
        { type: 'cmd', uid: this.uid, command, payload },
        { timeoutMs: 9000, retryDelays: [2500] }
      );
      return this.room;
    }

    throw new Error('Вы не подключены к комнате');
  }

  closeRoomAsHost() {
    if (this.role === 'host' && this.roomCode) {
      const t = roomTopics(this.roomCode);
      this._publishAll(t.state, JSON.stringify({ roomId: this.roomId, closed: true }), { retain: false });
      this._publishAll(t.state, '', { retain: true }); // Clear retained room snapshot
      clearSavedHostRoom(this.roomCode);
    }
    this.destroy();
  }

  destroy() {
    this.destroyed = true;
    this._detachWindowListeners();
    this._releaseWakeLock();

    if (this.presenceTimer) {
      clearInterval(this.presenceTimer);
      this.presenceTimer = null;
    }
    if (this.presencePruneTimer) {
      clearInterval(this.presencePruneTimer);
      this.presencePruneTimer = null;
    }

    this._rejectAllPending(new Error('Соединение закрыто'));

    for (const slot of this.brokerSlots.values()) {
      if (slot.retryTimer) {
        clearTimeout(slot.retryTimer);
        slot.retryTimer = null;
      }
      if (slot.client) {
        try {
          slot.client.close();
        } catch {
          // ignore
        }
        slot.client = null;
      }
      slot.open = false;
      slot.connecting = false;
    }
    this.brokerSlots.clear();
  }
}
