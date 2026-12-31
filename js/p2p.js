import {
  createRoomData,
  generateRoomCode,
  normalizeRoom,
  rebindPlayerUid
} from './engine.js';
import { executeRoomCommand } from './commands.js';
import { MqttWsClient } from './mqtt-ws.js';
import { makeError } from './i18n.js';

export const RELAY_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt'
];

const TOPIC_PREFIX = 'pbabi/v2/r/';
const P2P_UID_KEY = 'poker_babi_p2p_uid_v1';
const HOST_ROOM_PREFIX = 'poker_babi_host_room_v1_';
const PRESENCE_INTERVAL_MS = 10000;
const PRESENCE_STALE_MS = 35000;
const RECLAIM_ACTIVE_WINDOW_MS = 28000;
const HOST_HEARTBEAT_INTERVAL_MS = 12000;
const HOST_STALE_MS = 32000;
const RESUME_PROTECT_MS = 20000;
const MAX_SEEN_REQS = 120;
const MAX_SAVED_HOST_ROOMS = 6;

// In-memory fallback for Safari Private Mode & QuotaExceededError
const memoryStore = new Map();
const memoryFallbackKeys = new Set();

function safeGet(key) {
  if (memoryFallbackKeys.has(key)) {
    return memoryStore.has(key) ? memoryStore.get(key) : null;
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryStore.has(key) ? memoryStore.get(key) : null;
  }
}

function safeSet(key, val) {
  const str = String(val);
  try {
    localStorage.setItem(key, str);
    memoryFallbackKeys.delete(key);
    memoryStore.delete(key);
  } catch {
    memoryStore.set(key, str);
    memoryFallbackKeys.add(key);
  }
}

function safeRemove(key) {
  memoryFallbackKeys.delete(key);
  memoryStore.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function pruneSavedHostRooms(keepCode) {
  try {
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(HOST_ROOM_PREFIX) && k !== HOST_ROOM_PREFIX + keepCode) {
        let updatedAt = 0;
        try {
          const parsed = JSON.parse(localStorage.getItem(k) || '{}');
          updatedAt = Number(parsed?.updatedAt) || 0;
        } catch {
          updatedAt = 0;
        }
        entries.push({ k, updatedAt });
      }
    }
    if (entries.length >= MAX_SAVED_HOST_ROOMS) {
      entries.sort((a, b) => a.updatedAt - b.updatedAt);
      const toDrop = entries.length - MAX_SAVED_HOST_ROOMS + 1;
      for (let i = 0; i < toDrop; i++) {
        localStorage.removeItem(entries[i].k);
      }
    }
  } catch {
    // ignore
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
    const raw = safeGet(HOST_ROOM_PREFIX + code.trim().toUpperCase());
    return raw ? normalizeRoom(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveHostRoom(code, room) {
  const upper = code.trim().toUpperCase();
  pruneSavedHostRooms(upper);
  safeSet(HOST_ROOM_PREFIX + upper, JSON.stringify(sanitize(room)));
}

export function clearSavedHostRoom(code) {
  if (!code) return;
  safeRemove(HOST_ROOM_PREFIX + code.trim().toUpperCase());
}

function roomTopics(code, uid = null) {
  const base = `${TOPIC_PREFIX}${code.trim().toUpperCase()}`;
  return {
    state: `${base}/state`,
    cmd: `${base}/cmd`,
    presence: `${base}/presence`,
    ackPrefix: `${base}/ack/`,
    myAck: uid ? `${base}/ack/${uid}` : null
  };
}

/**
 * Zero-setup, cross-browser multiplayer backend using active-active dual MQTT-over-WSS relays.
 * Hardened against retained-state races, seat hijacking, stale dual-broker rollback,
 * half-open mobile sockets, host spoofing, and redundant DOM re-renders.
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
    this.joined = false; // Gate retained state emissions until guest hello succeeds!

    // Active-active broker slots
    this.brokerSlots = new Map();
    this._reconnectingNow = false;

    // Host fields
    this.seenReqIds = new Map(); // reqId -> { uid, ack }
    this.guestLastSeen = new Map(); // uid -> timestamp
    this.presencePruneTimer = null;
    this.hostHeartbeatTimer = null;
    this.resumedAt = 0;
    this.wakeLock = null;

    // Guest fields
    this.guestName = '';
    this.pendingReqs = new Map(); // reqId -> { envelope, resolve, reject, timer, retryTimers }
    this.presenceTimer = null;
    this.lastHostSeenAt = 0;
    this.lastRoomSeq = 0;
    this.lastRoomUpdatedAt = 0;
    this.lastRoomCreatedAt = 0;

    // Listeners
    this.stateCb = null;
    this.statusCb = null;
    this.closedCb = null;
    this.status = {
      state: 'idle',
      label: '',
      statusKey: 'conn.opening',
      statusParams: {},
      peersOnline: 0,
      wakeLocked: false,
      brokersOnline: 0,
      brokersTotal: this.brokers.length
    };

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
    const next = { ...this.status, ...patch, brokersTotal: this.brokers.length };
    const changed =
      next.state !== this.status.state ||
      next.label !== this.status.label ||
      next.statusKey !== this.status.statusKey ||
      next.peersOnline !== this.status.peersOnline ||
      next.wakeLocked !== this.status.wakeLocked ||
      next.brokersOnline !== this.status.brokersOnline;
    this.status = next;
    if (changed && this.statusCb) this.statusCb(this.getStatus());
  }

  _emitState(room, { force = false } = {}) {
    if (!room) return;
    const normalized = normalizeRoom(room);
    const seq = Number(normalized.stateSeq) || 0;
    const updatedAt = Number(normalized.updatedAt) || 0;

    if (!force && this.room) {
      if (seq > 0 && this.lastRoomSeq > 0) {
        if (seq <= this.lastRoomSeq) return; // Strict monotonic dedup eliminates 2-3x DOM wipes!
      } else if (updatedAt <= this.lastRoomUpdatedAt) {
        return;
      }
    }

    this.room = normalized;
    if (seq > 0) this.lastRoomSeq = Math.max(this.lastRoomSeq, seq);
    if (updatedAt > 0) this.lastRoomUpdatedAt = Math.max(this.lastRoomUpdatedAt, updatedAt);
    if (normalized.createdAt) this.lastRoomCreatedAt = normalized.createdAt;
    if (normalized.roomId) this.roomId = normalized.roomId;

    if (this.stateCb) {
      try {
        this.stateCb(this.room);
      } catch {
        // Isolate UI callback exceptions from protocol state
      }
    }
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
    if (
      typeof navigator === 'undefined' ||
      !navigator.wakeLock ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible'
    ) {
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

  _pingOpenBrokers() {
    for (const slot of this.brokerSlots.values()) {
      if (slot.open && slot.client) {
        slot.client.pingNow(4500);
      }
    }
  }

  _handleVisibilityChange() {
    if (this.destroyed || typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (this.role === 'host') {
      this._acquireWakeLock();
    }
    this._pingOpenBrokers();
    this._ensureAllBrokersConnected(true);
    if (this.role === 'guest' && this._openBrokerCount() > 0) {
      this._publishPresence();
      this._updateConnectionStatus();
    }
  }

  _handleOnline() {
    if (this.destroyed) return;
    this._pingOpenBrokers();
    this._ensureAllBrokersConnected(true);
  }

  async reconnectNow() {
    if (this.destroyed || !this.roomCode || this._reconnectingNow) return;
    this._reconnectingNow = true;
    this._setStatus({ state: 'reconnecting', statusKey: 'conn.reconnecting', label: 'Переподключаемся…' });

    try {
      for (const slot of this.brokerSlots.values()) {
        if (slot.retryTimer) {
          clearTimeout(slot.retryTimer);
          slot.retryTimer = null;
        }
        slot.retryCount = 0;
        if (slot.open && slot.client) {
          slot.client.pingNow(3500);
        } else if (!slot.connecting) {
          this._connectBrokerSlot(slot).catch(() => {});
        }
      }

      await this._waitForAnyOpenBroker(6000);
      if (this.destroyed) return;

      if (this.role === 'host' && this.room) {
        this._broadcastState();
        this._publishHostHeartbeat();
      } else if (this.role === 'guest') {
        this._publishPresence();
        try {
          const ack = await this._sendGuestSync(6000);
          if (ack?.room) {
            this.lastHostSeenAt = Date.now();
            this._emitState(normalizeRoom(ack.room));
          }
        } catch (err) {
          if (err?.code === 'KICKED') {
            this.destroy();
            if (this.closedCb) this.closedCb(err);
            return;
          }
        }
      }
    } finally {
      this._reconnectingNow = false;
      if (!this.destroyed) {
        this._updateConnectionStatus();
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
    return [t.state, t.myAck, t.presence];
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

        if (this.role === 'host' && this.room) {
          this._publishStateToClient(client);
          this._publishHostHeartbeatToClient(client);
        } else if (this.role === 'guest') {
          this._publishPresenceToClient(client);
          // Immediately flush any pending guest requests onto this newly opened broker
          const t = roomTopics(this.roomCode);
          for (const entry of this.pendingReqs.values()) {
            if (entry.envelope) {
              client.publish(t.cmd, entry.envelope, { retain: false });
            }
          }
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
        this._connectBrokerSlot(slot).catch(() => {});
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
          this._connectBrokerSlot(slot).catch(() => {});
        }
      }
    }
  }

  async _connectFirstAvailableBroker(timeoutMs = 10000) {
    const slots = Array.from(this.brokerSlots.values());
    if (slots.length === 0) {
      throw makeError('NO_BROKERS', 'Не налаштовані сервери підключення');
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let failed = 0;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(makeError('BROKER_UNREACHABLE', 'Не удалось подключиться к серверу стола — проверьте интернет и попробуйте снова'));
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
              reject(makeError('BROKER_UNREACHABLE', 'Сервер стола недоступен — проверьте интернет (или выберите режим «Один телефон»)'));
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
        this._setStatus({
          state: 'reconnecting',
          statusKey: 'conn.reconnecting',
          statusParams: {},
          label: 'Переподключение…',
          brokersOnline: 0
        });
      }
      return;
    }

    if (this.role === 'host') {
      const peersOnline = this._countOnlineGuests();
      this._setStatus({
        state: 'connected',
        statusKey: peersOnline > 0 ? 'conn.host_online' : 'conn.host_open',
        statusParams: { count: peersOnline },
        label: peersOnline > 0 ? `Онлайн: +${peersOnline}` : 'Стол открыт',
        peersOnline,
        brokersOnline: online
      });
    } else if (this.role === 'guest') {
      const hostStale = this.joined && this.lastHostSeenAt > 0 && Date.now() - this.lastHostSeenAt > HOST_STALE_MS;
      if (hostStale) {
        this._setStatus({
          state: 'reconnecting',
          statusKey: 'conn.host_offline',
          statusParams: {},
          label: 'Ведущий офлайн…',
          brokersOnline: online
        });
      } else {
        this._setStatus({
          state: 'connected',
          statusKey: 'conn.connected',
          statusParams: {},
          label: 'Подключено',
          brokersOnline: online
        });
      }
    }
  }

  _countOnlineGuests() {
    const now = Date.now();
    const validUids = this.room?.playerUids || {};
    let count = 0;
    for (const [uid, ts] of this.guestLastSeen.entries()) {
      if (now - ts > PRESENCE_STALE_MS) {
        this.guestLastSeen.delete(uid);
      } else if (uid !== this.uid && !uid.startsWith('manual_') && validUids[uid]) {
        count++;
      }
    }
    return count;
  }

  _startHostTimers() {
    if (this.presencePruneTimer) clearInterval(this.presencePruneTimer);
    this.presencePruneTimer = setInterval(() => {
      if (this.destroyed || this.role !== 'host') return;
      this._updateConnectionStatus();
    }, 8000);

    if (this.hostHeartbeatTimer) clearInterval(this.hostHeartbeatTimer);
    this.hostHeartbeatTimer = setInterval(() => {
      if (this.destroyed || this.role !== 'host') return;
      this._publishHostHeartbeat();
    }, HOST_HEARTBEAT_INTERVAL_MS);
  }

  _publishHostHeartbeatToClient(client) {
    if (!this.roomCode || !client?.isOpen) return;
    const t = roomTopics(this.roomCode);
    client.publish(t.presence, JSON.stringify({ uid: this.uid, role: 'host', roomId: this.roomId, ts: Date.now() }), { retain: false });
  }

  _publishHostHeartbeat() {
    if (!this.roomCode) return;
    const t = roomTopics(this.roomCode);
    this._publishAll(t.presence, JSON.stringify({ uid: this.uid, role: 'host', roomId: this.roomId, ts: Date.now() }), { retain: false });
  }

  // ==================== HOST LIFECYCLE ====================

  async createRoom(hostName) {
    this.role = 'host';
    this.joined = true;
    this.roomCode = generateRoomCode();
    this.roomId = randomId('rm', 10);
    const created = createRoomData(this.roomCode, this.uid, hostName);
    created.roomId = this.roomId;
    this.room = created;
    this.lastRoomSeq = created.stateSeq || 1;
    this.lastRoomUpdatedAt = created.updatedAt;
    this.lastRoomCreatedAt = created.createdAt;
    saveHostRoom(this.roomCode, this.room);

    this._setStatus({ state: 'connecting', statusKey: 'conn.opening', label: 'Открываем стол…', peersOnline: 0 });
    this._initBrokerSlots();
    this._attachWindowListeners();

    try {
      await this._connectFirstAvailableBroker(10000);
    } catch (err) {
      clearSavedHostRoom(this.roomCode);
      this.destroy();
      throw err;
    }

    if (this.destroyed) return null;

    this._acquireWakeLock();
    this._startHostTimers();
    this._broadcastState();
    this._publishHostHeartbeat();
    this._updateConnectionStatus();
    this._emitState(this.room, { force: true });
    return this.room;
  }

  async resumeHostRoom(code) {
    const upper = String(code || '').trim().toUpperCase();
    const saved = getSavedHostRoom(upper);
    if (!saved) {
      throw makeError('NO_SAVED_ROOM', `Сохранённая комната ${upper} не найдена на этом устройстве`, { code: upper });
    }
    if (saved.hostUid !== this.uid) {
      this.uid = saved.hostUid;
      safeSet(P2P_UID_KEY, this.uid);
    }

    this.role = 'host';
    this.joined = true;
    this.roomCode = upper;
    this.roomId = saved.roomId || `rm_${upper}_${saved.createdAt || Date.now()}`;
    saved.roomId = this.roomId;
    this.room = saved;
    this.lastRoomSeq = Number(saved.stateSeq) || 1;
    this.lastRoomUpdatedAt = saved.updatedAt || Date.now();
    this.lastRoomCreatedAt = saved.createdAt || 0;
    this.resumedAt = Date.now();
    saveHostRoom(this.roomCode, this.room);

    this._setStatus({ state: 'connecting', statusKey: 'conn.resuming', statusParams: { code: upper }, label: 'Восстанавливаем стол…', peersOnline: 0 });
    this._initBrokerSlots();
    this._attachWindowListeners();

    try {
      await this._connectFirstAvailableBroker(10000);
    } catch (err) {
      this.destroy();
      throw err;
    }

    if (this.destroyed) return null;

    this._acquireWakeLock();
    this._startHostTimers();
    this._broadcastState();
    this._publishHostHeartbeat();
    this._updateConnectionStatus();
    this._emitState(saved, { force: true });
    return saved;
  }

  _buildStateEnvelope() {
    const stripped = stripHistoryForBroadcast(this.room);
    if (stripped) stripped.roomId = this.roomId;
    return JSON.stringify({
      roomId: this.roomId,
      stateSeq: this.room.stateSeq || 1,
      createdAt: this.room.createdAt || 0,
      updatedAt: this.room.updatedAt,
      closed: false,
      room: stripped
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

  _rememberAck(reqId, uid, ackObj) {
    this.seenReqIds.set(reqId, { uid, ack: ackObj });
    if (this.seenReqIds.size > MAX_SEEN_REQS) {
      const oldestKey = this.seenReqIds.keys().next().value;
      this.seenReqIds.delete(oldestKey);
    }
  }

  _sendHostAck(uid, ackObj) {
    if (!uid) return;
    const t = roomTopics(this.roomCode, uid);
    this._publishAll(t.myAck, JSON.stringify({ ...ackObj, roomId: this.roomId }), { retain: false });
  }

  _handleRelayMessage(topic, payloadStr) {
    if (!payloadStr) return;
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
        if (typeof msg.uid === 'string' && msg.uid && msg.uid !== this.uid && msg.role !== 'host' && msg.online !== false) {
          if (this.room?.playerUids?.[msg.uid]) {
            this.guestLastSeen.set(msg.uid, Date.now());
            this._updateConnectionStatus();
          }
        }
        return;
      }
      if (topic === t.cmd) {
        this._handleHostCommand(msg);
      }
      return;
    }

    // Guest messages
    if (topic === t.presence) {
      if (msg.role === 'host' && (!msg.roomId || !this.roomId || msg.roomId === this.roomId)) {
        this.lastHostSeenAt = Date.now();
        if (this.status.state === 'reconnecting' && this._openBrokerCount() > 0) {
          this._updateConnectionStatus();
        }
      }
      return;
    }

    if (topic === t.state) {
      // Critical fix: IGNORE retained state snapshots while hello ACK hasn't succeeded yet!
      if (!this.joined) return;

      if (msg.closed) {
        // Require explicit matching roomId so spoofed {closed:true} packets can't kill guests
        if (this.roomId && msg.roomId === this.roomId) {
          this.destroy();
          if (this.closedCb) this.closedCb(makeError('HOST_CLOSED_ROOM', 'Ведущий закрыл стол'));
        }
        return;
      }

      if (msg.room) {
        const incomingRoomId = msg.roomId || msg.room.roomId || null;
        if (this.roomId && incomingRoomId !== this.roomId) {
          // Reject stale or mismatched roomId snapshots from other games/spoofers
          return;
        }
        this.lastHostSeenAt = Date.now();
        const incoming = normalizeRoom(msg.room);
        if (incomingRoomId) incoming.roomId = incomingRoomId;
        this._emitState(incoming);
      }
      return;
    }

    if (topic === t.myAck && msg.reqId) {
      const pending = this.pendingReqs.get(msg.reqId);
      if (pending) {
        if (this.roomId && msg.roomId && msg.roomId !== this.roomId) {
          return;
        }
        this._clearPendingReq(msg.reqId);
        this.lastHostSeenAt = Date.now();
        if (msg.roomId && !this.roomId) this.roomId = msg.roomId;
        if (msg.room && this.joined) {
          const incoming = normalizeRoom(msg.room);
          if (msg.roomId) incoming.roomId = msg.roomId;
          this._emitState(incoming);
        }
        if (msg.ok) {
          pending.resolve(msg);
        } else {
          const err = makeError(msg.code || 'ACTION_FAILED', msg.error || 'Действие не выполнено', msg.params || {});
          pending.reject(err);
        }
      }
    }
  }

  _handleHostCommand(msg) {
    const { reqId, type, uid, name, command, payload, forceReclaim } = msg;
    if (typeof reqId !== 'string' || !reqId || typeof uid !== 'string' || !uid) return;

    // Security: never allow remote MQTT clients to spoof hostUid!
    if (uid === this.uid || uid === this.room?.hostUid) {
      return;
    }

    // Deduplicate identical requests received across multiple brokers (verify uid matches)
    if (this.seenReqIds.has(reqId)) {
      const cached = this.seenReqIds.get(reqId);
      if (cached && cached.uid === uid) {
        this._sendHostAck(uid, cached.ack);
      }
      return;
    }

    if (type !== 'hello' && this.room?.playerUids?.[uid]) {
      this.guestLastSeen.set(uid, Date.now());
      this._updateConnectionStatus();
    }

    if (type === 'sync') {
      if (this.room?.playerUids?.[uid]) {
        const ack = { reqId, ok: true, room: stripHistoryForBroadcast(this.room) };
        this._rememberAck(reqId, uid, ack);
        this._sendHostAck(uid, ack);
      } else {
        const ack = { reqId, ok: false, code: 'KICKED', error: 'Вас удалили из комнаты' };
        this._rememberAck(reqId, uid, ack);
        this._sendHostAck(uid, ack);
      }
      return;
    }

    if (type === 'hello') {
      try {
        const existingByUid = this.room.state.players.find((p) => p.uid === uid);
        if (existingByUid) {
          this.guestLastSeen.set(uid, Date.now());
          this._updateConnectionStatus();
          const ack = { reqId, ok: true, room: stripHistoryForBroadcast(this.room) };
          this._rememberAck(reqId, uid, ack);
          this._sendHostAck(uid, ack);
          return;
        }

        const cleanName = String(name || '').trim().slice(0, 20);
        const existingByName = this.room.state.players.find(
          (p) => p.name.toLowerCase() === cleanName.toLowerCase()
        );

        if (existingByName && existingByName.uid !== this.room.hostUid) {
          const isManual = existingByName.uid.startsWith('manual_');
          const lastSeen = this.guestLastSeen.get(existingByName.uid) || 0;
          const withinResumeGrace = !isManual && this.resumedAt > 0 && Date.now() - this.resumedAt < RESUME_PROTECT_MS;
          const isRecentlyActive = withinResumeGrace || (!isManual && Date.now() - lastSeen < RECLAIM_ACTIVE_WINDOW_MS);

          if (!isRecentlyActive || forceReclaim) {
            this.room = rebindPlayerUid(this.room, existingByName.uid, uid);
            this.room.roomId = this.roomId;
            this.guestLastSeen.delete(existingByName.uid);
            this.guestLastSeen.set(uid, Date.now());
            saveHostRoom(this.roomCode, this.room);

            const ack = {
              reqId,
              ok: true,
              reclaimed: true,
              room: stripHistoryForBroadcast(this.room)
            };
            this._rememberAck(reqId, uid, ack);
            this._broadcastState();
            this._sendHostAck(uid, ack);
            this._emitState(this.room);
            this._updateConnectionStatus();
            return;
          }

          const ack = {
            reqId,
            ok: false,
            code: 'NAME_IN_USE',
            params: { name: existingByName.name },
            error: `Игрок «${existingByName.name}» уже за столом.`
          };
          this._rememberAck(reqId, uid, ack);
          this._sendHostAck(uid, ack);
          return;
        }

        this.room = executeRoomCommand(this.room, uid, 'join', { name: cleanName });
        this.room.roomId = this.roomId;
        this.guestLastSeen.set(uid, Date.now());
        saveHostRoom(this.roomCode, this.room);

        const ack = { reqId, ok: true, room: stripHistoryForBroadcast(this.room) };
        this._rememberAck(reqId, uid, ack);
        this._broadcastState();
        this._sendHostAck(uid, ack);
        this._emitState(this.room);
        this._updateConnectionStatus();
      } catch (err) {
        const ack = {
          reqId,
          ok: false,
          code: err?.code || 'ACTION_FAILED',
          params: err?.params || {},
          error: err?.message || 'Не удалось войти за стол'
        };
        this._rememberAck(reqId, uid, ack);
        this._sendHostAck(uid, ack);
      }
      return;
    }

    if (type === 'cmd') {
      try {
        // Guard host-only topology mutations in P2P mode
        if (command === 'transfer_host' || (command === 'remove_player' && payload?.targetUid === this.room.hostUid)) {
          throw makeError('P2P_HOST_LOCKED', 'В P2P-режиме ведущий не может передать или удалить свою роль');
        }
        this.room = executeRoomCommand(this.room, uid, command, payload || {});
        this.room.roomId = this.roomId;
        saveHostRoom(this.roomCode, this.room);

        const ack = { reqId, ok: true, room: stripHistoryForBroadcast(this.room) };
        this._rememberAck(reqId, uid, ack);
        this._broadcastState();
        this._sendHostAck(uid, ack);
        this._emitState(this.room);
      } catch (err) {
        const ack = {
          reqId,
          ok: false,
          code: err?.code || 'ACTION_FAILED',
          params: err?.params || {},
          error: err?.message || 'Действие отклонено'
        };
        this._rememberAck(reqId, uid, ack);
        this._sendHostAck(uid, ack);
      }
    }
  }

  // ==================== GUEST LIFECYCLE ====================

  async joinRoom(code, playerName, { forceReclaim = false } = {}) {
    const upper = String(code || '').trim().toUpperCase();
    this.role = 'guest';
    this.joined = false;
    this.roomCode = upper;
    this.roomId = null;
    this.guestName = String(playerName || '').trim().slice(0, 20);
    this.lastRoomSeq = 0;
    this.lastRoomUpdatedAt = 0;
    this.lastRoomCreatedAt = 0;

    this._setStatus({ state: 'connecting', statusKey: 'conn.joining', statusParams: { code: upper }, label: 'Подключаемся к столу…' });
    this._initBrokerSlots();
    this._attachWindowListeners();

    try {
      await this._connectFirstAvailableBroker(10000);
      if (this.destroyed) return null;
      const room = await this._sendGuestHello({ forceReclaim, timeoutMs: 11000 });
      if (this.destroyed) return null;

      this.joined = true;
      this.lastHostSeenAt = Date.now();
      this._startGuestPresenceLoop();
      this._updateConnectionStatus();
      this._emitState(room, { force: true });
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
        retryDelays: [1800, 4200, 6800],
        timeoutError: makeError('HOST_TIMEOUT', `Ведущий комнаты ${this.roomCode} не отвечает. Проверьте код и что у ведущего открыт сайт.`, {
          code: this.roomCode
        })
      }
    );
    const room = normalizeRoom(ack.room);
    if (ack.roomId) room.roomId = ack.roomId;
    return room;
  }

  async _sendGuestSync(timeoutMs = 6000) {
    const reqId = randomId('sy', 10);
    return this._sendGuestRequestWithRetry(
      reqId,
      { type: 'sync', uid: this.uid },
      {
        timeoutMs,
        retryDelays: [1800, 3800],
        timeoutError: makeError('CMD_TIMEOUT', 'Ведущий не ответил вовремя — попробуйте ещё раз')
      }
    );
  }

  _clearPendingReq(reqId) {
    const entry = this.pendingReqs.get(reqId);
    if (!entry) return;
    clearTimeout(entry.timer);
    for (const rt of entry.retryTimers) clearTimeout(rt);
    this.pendingReqs.delete(reqId);
  }

  _sendGuestRequestWithRetry(reqId, body, { timeoutMs = 10000, retryDelays = [1800, 4200, 6800], timeoutError } = {}) {
    const t = roomTopics(this.roomCode);
    const envelope = JSON.stringify({ ...body, reqId });

    return new Promise((resolve, reject) => {
      const retryTimers = [];
      const timer = setTimeout(() => {
        this._clearPendingReq(reqId);
        reject(timeoutError || makeError('CMD_TIMEOUT', 'Ведущий не ответил вовремя — попробуйте ещё раз'));
      }, timeoutMs);

      this.pendingReqs.set(reqId, { envelope, resolve, reject, timer, retryTimers });

      const sentNow = this._publishAll(t.cmd, envelope, { retain: false });
      if (sentNow === 0) {
        retryTimers.push(
          setTimeout(() => {
            if (this.pendingReqs.has(reqId)) {
              this._publishAll(t.cmd, envelope, { retain: false });
            }
          }, 700)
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
      this._updateConnectionStatus();
    }, PRESENCE_INTERVAL_MS);
  }

  // ==================== SHARED DISPATCH & CLEANUP ====================

  async dispatch(command, payload = {}) {
    if (this.role === 'host') {
      if (command === 'transfer_host' || (command === 'remove_player' && payload?.targetUid === this.room?.hostUid)) {
        throw makeError('P2P_HOST_LOCKED', 'В P2P-режиме ведущий не может передать или удалить свою роль');
      }
      this.room = executeRoomCommand(this.room, this.uid, command, payload);
      this.room.roomId = this.roomId;
      saveHostRoom(this.roomCode, this.room);
      this._broadcastState();
      this._emitState(this.room);
      return this.room;
    }

    if (this.role === 'guest') {
      if (this._openBrokerCount() === 0) {
        await this._waitForAnyOpenBroker(3500);
      }
      if (this._openBrokerCount() === 0) {
        throw makeError('OFFLINE_RETRY', 'Нет связи — переподключаемся, повторите через пару секунд');
      }
      const reqId = randomId('c', 10);
      await this._sendGuestRequestWithRetry(
        reqId,
        { type: 'cmd', uid: this.uid, command, payload },
        { timeoutMs: 10000, retryDelays: [1800, 4200, 6800] }
      );
      return this.room;
    }

    throw makeError('NOT_CONNECTED', 'Вы не подключены к комнате');
  }

  closeRoomAsHost() {
    if (this.role === 'host' && this.roomCode) {
      const t = roomTopics(this.roomCode);
      // Retain closed flag so briefly offline/locked guests learn the room ended on wake!
      this._publishAll(
        t.state,
        JSON.stringify({ roomId: this.roomId, closed: true, ts: Date.now() }),
        { retain: true }
      );
      clearSavedHostRoom(this.roomCode);
    }
    this.destroy();
  }

  destroy() {
    if (this.role === 'guest' && this.roomCode && this._openBrokerCount() > 0) {
      const t = roomTopics(this.roomCode);
      this._publishAll(t.presence, JSON.stringify({ uid: this.uid, online: false, ts: Date.now() }), { retain: false });
    }
    this.destroyed = true;
    this.joined = false;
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
    if (this.hostHeartbeatTimer) {
      clearInterval(this.hostHeartbeatTimer);
      this.hostHeartbeatTimer = null;
    }

    this._rejectAllPending(makeError('CONN_CLOSED', 'Соединение закрыто'));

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
