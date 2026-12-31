import { createRoomData, generateRoomCode, normalizeRoom } from './engine.js';
import { executeRoomCommand } from './commands.js';

const PEERJS_CDNS = [
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js',
  'https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js',
  'https://unpkg.com/peerjs@1/dist/peerjs.min.js'
];

const PEER_PREFIX = 'poker-babi-v1-';
const P2P_UID_KEY = 'poker_babi_p2p_uid_v1';
const HOST_ROOM_PREFIX = 'poker_babi_host_room_v1_';

const PEER_OPTIONS = {
  debug: 1,
  pingInterval: 5000,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ]
  }
};

let peerJsLoaderPromise = null;

function sanitize(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function getOrCreateP2PUid() {
  let uid = localStorage.getItem(P2P_UID_KEY);
  if (!uid) {
    uid = 'u_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-3);
    localStorage.setItem(P2P_UID_KEY, uid);
  }
  return uid;
}

export function getSavedHostRoom(code) {
  if (!code) return null;
  try {
    const raw = localStorage.getItem(HOST_ROOM_PREFIX + code.toUpperCase());
    return raw ? normalizeRoom(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveHostRoom(code, room) {
  try {
    localStorage.setItem(HOST_ROOM_PREFIX + code.toUpperCase(), JSON.stringify(sanitize(room)));
  } catch {
    // ignore quota errors
  }
}

export function clearSavedHostRoom(code) {
  if (!code) return;
  try {
    localStorage.removeItem(HOST_ROOM_PREFIX + code.toUpperCase());
  } catch {
    // ignore
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      s.remove();
      reject(new Error(`Не удалось загрузить ${src}`));
    };
    document.head.appendChild(s);
  });
}

async function loadPeerJs() {
  if (typeof window !== 'undefined' && typeof window.Peer === 'function') {
    return window.Peer;
  }
  if (!peerJsLoaderPromise) {
    peerJsLoaderPromise = (async () => {
      let lastErr = null;
      for (const url of PEERJS_CDNS) {
        try {
          await loadScript(url);
          if (typeof window.Peer === 'function') return window.Peer;
        } catch (err) {
          lastErr = err;
        }
      }
      peerJsLoaderPromise = null;
      throw lastErr || new Error('Не удалось загрузить модуль P2P-связи (проверьте интернет)');
    })();
  }
  return peerJsLoaderPromise;
}

function peerIdForRoom(code) {
  return PEER_PREFIX + code.toUpperCase();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Host-authoritative WebRTC P2P backend using PeerJS.
 * - Host phone holds the authoritative room state in memory + localStorage.
 * - Friends connect directly to the host phone by 4-char room code.
 * - Zero Firebase, zero accounts, zero configuration.
 */
export class P2PBackend {
  constructor() {
    this.mode = 'p2p';
    this.uid = getOrCreateP2PUid();
    this.role = null; // 'host' | 'guest'
    this.roomCode = null;
    this.room = null;
    this.peer = null;
    this.destroyed = false;

    // Host fields
    this.guestConns = new Map(); // peerId -> { conn, uid }
    this.wakeLock = null;

    // Guest fields
    this.hostConn = null;
    this.guestName = '';
    this.pendingReqs = new Map(); // reqId -> { resolve, reject, timer }
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.heartbeatTimer = null;

    // Listeners
    this.stateCb = null;
    this.statusCb = null;
    this.closedCb = null;
    this.status = { state: 'idle', label: '', peersOnline: 0, wakeLocked: false };

    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
    this._onOnline = this._handleOnline.bind(this);
    this._onBeforeUnload = this._handleBeforeUnload.bind(this);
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
    this.status = { ...this.status, ...patch };
    if (this.statusCb) this.statusCb(this.getStatus());
  }

  _emitState(room) {
    this.room = room ? normalizeRoom(room) : null;
    if (this.stateCb) this.stateCb(this.room);
  }

  _attachWindowListeners() {
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    window.addEventListener('online', this._onOnline);
    window.addEventListener('beforeunload', this._onBeforeUnload);
  }

  _detachWindowListeners() {
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    window.removeEventListener('online', this._onOnline);
    window.removeEventListener('beforeunload', this._onBeforeUnload);
  }

  _handleBeforeUnload() {
    if (this.role === 'host' && this.roomCode && this.room) {
      saveHostRoom(this.roomCode, this.room);
    }
  }

  async _acquireWakeLock() {
    if (!navigator.wakeLock || document.visibilityState !== 'visible') return;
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

  async _handleVisibilityChange() {
    if (this.destroyed || document.visibilityState !== 'visible') return;
    if (this.role === 'host') {
      this._acquireWakeLock();
      if (this.peer && !this.peer.destroyed && this.peer.disconnected) {
        try {
          this.peer.reconnect();
        } catch {
          // ignore
        }
      } else if ((!this.peer || this.peer.destroyed) && this.roomCode) {
        try {
          const Peer = await loadPeerJs();
          this.peer = await this._openPeer(Peer, peerIdForRoom(this.roomCode), 8000);
          this._setupHostPeerHandlers();
          this._updateHostPeerCount();
        } catch {
          this._setStatus({ state: 'reconnecting', label: 'Переподключаем стол…' });
        }
      }
    } else if (this.role === 'guest') {
      if (!this.hostConn || !this.hostConn.open) {
        this._scheduleGuestReconnect(150);
      }
    }
  }

  _handleOnline() {
    if (this.destroyed) return;
    if (this.role === 'host' && this.peer && this.peer.disconnected && !this.peer.destroyed) {
      try {
        this.peer.reconnect();
      } catch {
        // ignore
      }
    } else if (this.role === 'guest' && (!this.hostConn || !this.hostConn.open)) {
      this._scheduleGuestReconnect(300);
    }
  }

  // ==================== HOST LIFECYCLE ====================

  async createRoom(hostName) {
    const Peer = await loadPeerJs();
    this.role = 'host';
    this._setStatus({ state: 'connecting', label: 'Открываем стол…', peersOnline: 0 });

    let code = null;
    let peer = null;

    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = generateRoomCode();
      try {
        peer = await this._openPeer(Peer, peerIdForRoom(candidate), 10000);
        code = candidate;
        break;
      } catch (err) {
        if (err?.peerType === 'unavailable-id') continue;
        throw err;
      }
    }

    if (!peer || !code) {
      throw new Error('Не удалось открыть комнату — попробуйте ещё раз');
    }

    this.roomCode = code;
    this.peer = peer;
    const room = createRoomData(code, this.uid, hostName);
    saveHostRoom(code, room);
    this._setupHostPeerHandlers();
    this._attachWindowListeners();
    this._acquireWakeLock();
    this._setStatus({ state: 'connected', label: 'Стол открыт', peersOnline: 0 });
    this._emitState(room);
    return room;
  }

  async resumeHostRoom(code) {
    const upper = code.toUpperCase();
    const saved = getSavedHostRoom(upper);
    if (!saved) {
      throw new Error(`Сохранённая комната ${upper} не найдена на этом устройстве`);
    }
    if (saved.hostUid !== this.uid) {
      // Align uid if saved from same device
      this.uid = saved.hostUid;
    }

    const Peer = await loadPeerJs();
    this.role = 'host';
    this.roomCode = upper;
    this._setStatus({ state: 'connecting', label: 'Восстанавливаем стол…', peersOnline: 0 });

    let peer = null;
    let lastErr = null;
    // Retry briefly in case the previous signaling socket is still expiring after reload
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        peer = await this._openPeer(Peer, peerIdForRoom(upper), 9000);
        break;
      } catch (err) {
        lastErr = err;
        if (err?.peerType === 'unavailable-id' && attempt < 4) {
          await sleep(1600);
          continue;
        }
        throw err;
      }
    }

    if (!peer) {
      throw lastErr || new Error('Не удалось восстановить комнату');
    }

    this.peer = peer;
    this._setupHostPeerHandlers();
    this._attachWindowListeners();
    this._acquireWakeLock();
    this._setStatus({ state: 'connected', label: 'Стол восстановлен', peersOnline: 0 });
    this._emitState(saved);
    return saved;
  }

  _setupHostPeerHandlers() {
    this.peer.on('connection', (conn) => {
      const peerId = conn.peer;
      const metaUid = conn.metadata?.uid || null;

      conn.on('open', () => {
        this.guestConns.set(peerId, { conn, uid: metaUid });
        this._updateHostPeerCount();
        // Push current state immediately for returning guests
        if (this.room) {
          try {
            conn.send({ type: 'state', room: sanitize(this.room) });
          } catch {
            // ignore
          }
        }
      });

      conn.on('data', (msg) => {
        this._handleHostIncomingMessage(conn, msg);
      });

      conn.on('close', () => {
        this.guestConns.delete(peerId);
        this._updateHostPeerCount();
      });

      conn.on('error', () => {
        this.guestConns.delete(peerId);
        this._updateHostPeerCount();
      });
    });

    this.peer.on('disconnected', () => {
      if (this.destroyed) return;
      this._setStatus({ state: 'reconnecting', label: 'Переподключаем сервер…' });
      setTimeout(() => {
        if (!this.destroyed && this.peer && this.peer.disconnected && !this.peer.destroyed) {
          try {
            this.peer.reconnect();
          } catch {
            // ignore
          }
        }
      }, 1200);
    });

    this.peer.on('open', () => {
      if (!this.destroyed) {
        this._updateHostPeerCount();
      }
    });

    this.peer.on('error', (err) => {
      console.warn('Host peer error:', err?.type, err);
      if (err?.type === 'network' || err?.type === 'server-error' || err?.type === 'socket-error') {
        this._setStatus({ state: 'reconnecting', label: 'Нет связи с сетью…' });
      }
    });
  }

  _updateHostPeerCount() {
    let openCount = 0;
    for (const entry of this.guestConns.values()) {
      if (entry.conn?.open) openCount++;
    }
    const label = openCount > 0 ? `Онлайн: +${openCount}` : 'Стол открыт';
    this._setStatus({ state: 'connected', label, peersOnline: openCount });
  }

  _handleHostIncomingMessage(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    const entry = this.guestConns.get(conn.peer) || { conn, uid: conn.metadata?.uid || null };
    this.guestConns.set(conn.peer, entry);

    if (msg.type === 'ping') {
      try {
        conn.send({ type: 'pong' });
      } catch {
        // ignore
      }
      return;
    }

    if (msg.type === 'hello') {
      const { reqId, uid, name } = msg;
      if (!uid) {
        this._sendAck(conn, reqId, false, 'Отсутствует ID игрока');
        return;
      }
      entry.uid = uid;
      try {
        const exists = this.room.state.players.some((p) => p.uid === uid);
        if (!exists) {
          this.room = executeRoomCommand(this.room, uid, 'join', { name });
          saveHostRoom(this.roomCode, this.room);
          this._emitState(this.room);
          this._broadcastState(conn.peer);
        }
        this._sendAck(conn, reqId, true, null, this.room);
      } catch (err) {
        this._sendAck(conn, reqId, false, err?.message || 'Не удалось войти за стол');
      }
      return;
    }

    if (msg.type === 'cmd') {
      const { reqId, command, payload } = msg;
      const actorUid = entry.uid || msg.uid;
      try {
        this.room = executeRoomCommand(this.room, actorUid, command, payload || {});
        saveHostRoom(this.roomCode, this.room);
        this._emitState(this.room);
        this._broadcastState();
        this._sendAck(conn, reqId, true);
      } catch (err) {
        this._sendAck(conn, reqId, false, err?.message || 'Действие отклонено');
      }
    }
  }

  _sendAck(conn, reqId, ok, error = null, room = null) {
    if (!conn || !conn.open) return;
    try {
      const msg = { type: 'ack', reqId, ok };
      if (error) msg.error = error;
      if (room) msg.room = sanitize(room);
      conn.send(msg);
    } catch {
      // ignore
    }
  }

  _broadcastState(excludePeerId = null) {
    if (!this.room) return;
    const payload = { type: 'state', room: sanitize(this.room) };
    for (const [peerId, entry] of this.guestConns.entries()) {
      if (peerId === excludePeerId) continue;
      if (entry.conn?.open) {
        try {
          entry.conn.send(payload);
        } catch {
          // ignore stale connection
        }
      }
    }
  }

  // ==================== GUEST LIFECYCLE ====================

  async joinRoom(code, playerName) {
    const Peer = await loadPeerJs();
    const upper = code.trim().toUpperCase();
    this.role = 'guest';
    this.roomCode = upper;
    this.guestName = String(playerName || '').trim();
    this._setStatus({ state: 'connecting', label: 'Подключаемся к ведущему…' });

    this.peer = await this._openPeer(Peer, undefined, 10000);
    this._setupGuestPeerHandlers();
    this._attachWindowListeners();

    const room = await this._connectGuestToHost(10000);
    this._startGuestHeartbeat();
    this._emitState(room);
    return room;
  }

  _setupGuestPeerHandlers() {
    this.peer.on('disconnected', () => {
      if (this.destroyed) return;
      if (this.peer && !this.peer.destroyed) {
        try {
          this.peer.reconnect();
        } catch {
          // ignore
        }
      }
    });

    this.peer.on('error', (err) => {
      console.warn('Guest peer error:', err?.type, err);
      if (err?.type === 'peer-unavailable') {
        this._rejectAllPending(new Error(`Комната ${this.roomCode} не найдена или ведущий закрыл вкладку`));
        this._setStatus({ state: 'reconnecting', label: 'Ждём ведущего…' });
      }
    });
  }

  async _connectGuestToHost(timeoutMs = 10000) {
    if (!this.peer || this.peer.destroyed) {
      const Peer = await loadPeerJs();
      this.peer = await this._openPeer(Peer, undefined, 10000);
      this._setupGuestPeerHandlers();
    }

    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {
        // ignore
      }
      this.hostConn = null;
    }

    const hostPeerId = peerIdForRoom(this.roomCode);

    const conn = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.peer?.off('error', onPeerError);
        fn(val);
      };

      const timer = setTimeout(() => {
        done(
          reject,
          new Error(
            `Не удалось подключиться к комнате ${this.roomCode}. Проверьте код и что у ведущего открыта вкладка.`
          )
        );
      }, timeoutMs);

      const onPeerError = (err) => {
        if (err?.type === 'peer-unavailable') {
          done(
            reject,
            new Error(`Комната ${this.roomCode} не найдена. Проверьте код или попросите ведущего открыть вкладку.`)
          );
        }
      };

      this.peer.on('error', onPeerError);

      const c = this.peer.connect(hostPeerId, {
        reliable: true,
        serialization: 'json',
        metadata: { uid: this.uid, name: this.guestName }
      });

      c.on('open', () => done(resolve, c));
      c.on('error', (err) => done(reject, err || new Error('Ошибка P2P-соединения')));
    });

    this.hostConn = conn;
    this.reconnectAttempts = 0;

    conn.on('data', (msg) => {
      this._handleGuestIncomingMessage(msg);
    });

    conn.on('close', () => {
      if (this.destroyed) return;
      this._rejectAllPending(new Error('Связь с ведущим прервалась — переподключаемся…'));
      this._setStatus({ state: 'reconnecting', label: 'Переподключение…' });
      this._scheduleGuestReconnect();
    });

    conn.on('error', () => {
      if (this.destroyed) return;
      this._setStatus({ state: 'reconnecting', label: 'Переподключение…' });
      this._scheduleGuestReconnect();
    });

    // Send hello handshake to register/reattach seat and get authoritative room state
    const ack = await this._sendGuestRequest({
      type: 'hello',
      uid: this.uid,
      name: this.guestName
    });

    this._setStatus({ state: 'connected', label: 'Подключено' });
    return normalizeRoom(ack.room);
  }

  _handleGuestIncomingMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'pong') return;

    if (msg.type === 'state' && msg.room) {
      this._emitState(msg.room);
      return;
    }

    if (msg.type === 'ack' && msg.reqId) {
      const pending = this.pendingReqs.get(msg.reqId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingReqs.delete(msg.reqId);
        if (msg.ok) pending.resolve(msg);
        else pending.reject(new Error(msg.error || 'Действие не выполнено'));
      }
      return;
    }

    if (msg.type === 'room_closed') {
      this.destroy();
      if (this.closedCb) this.closedCb('Ведущий закрыл комнату');
    }
  }

  _sendGuestRequest(payload, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      if (!this.hostConn || !this.hostConn.open) {
        reject(new Error('Нет связи с телефоном ведущего — ждём переподключения…'));
        return;
      }
      const reqId = 'r_' + Math.random().toString(36).slice(2, 10);
      const timer = setTimeout(() => {
        this.pendingReqs.delete(reqId);
        reject(new Error('Ведущий не ответил вовремя — попробуйте ещё раз'));
      }, timeoutMs);

      this.pendingReqs.set(reqId, { resolve, reject, timer });
      try {
        this.hostConn.send({ ...payload, reqId });
      } catch (err) {
        clearTimeout(timer);
        this.pendingReqs.delete(reqId);
        reject(err);
      }
    });
  }

  _rejectAllPending(err) {
    for (const [reqId, p] of this.pendingReqs.entries()) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pendingReqs.delete(reqId);
    }
  }

  _startGuestHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.destroyed || this.role !== 'guest') return;
      if (this.hostConn?.open) {
        try {
          this.hostConn.send({ type: 'ping' });
        } catch {
          this._scheduleGuestReconnect(400);
        }
      } else {
        this._scheduleGuestReconnect(400);
      }
    }, 10000);
  }

  _scheduleGuestReconnect(explicitDelay = null) {
    if (this.destroyed || this.role !== 'guest' || this.reconnectTimer) return;
    const delay =
      explicitDelay !== null
        ? explicitDelay
        : Math.min(5000, 1200 * Math.pow(1.6, Math.min(this.reconnectAttempts, 5)));
    this.reconnectAttempts++;
    this._setStatus({ state: 'reconnecting', label: 'Переподключение…' });

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.destroyed || this.role !== 'guest') return;
      if (this.hostConn?.open) {
        this._setStatus({ state: 'connected', label: 'Подключено' });
        return;
      }
      try {
        const room = await this._connectGuestToHost(8000);
        this._emitState(room);
      } catch {
        this._scheduleGuestReconnect();
      }
    }, delay);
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
      await this._sendGuestRequest({ type: 'cmd', uid: this.uid, command, payload });
      return this.room;
    }

    throw new Error('Вы не подключены к комнате');
  }

  closeRoomAsHost() {
    if (this.role === 'host') {
      for (const entry of this.guestConns.values()) {
        if (entry.conn?.open) {
          try {
            entry.conn.send({ type: 'room_closed' });
          } catch {
            // ignore
          }
        }
      }
      clearSavedHostRoom(this.roomCode);
    }
    this.destroy();
  }

  destroy() {
    this.destroyed = true;
    this._detachWindowListeners();
    this._releaseWakeLock();

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this._rejectAllPending(new Error('Соединение закрыто'));

    for (const entry of this.guestConns.values()) {
      try {
        entry.conn?.close();
      } catch {
        // ignore
      }
    }
    this.guestConns.clear();

    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {
        // ignore
      }
      this.hostConn = null;
    }

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  _openPeer(PeerCtor, requestedId, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = requestedId
        ? new PeerCtor(requestedId, PEER_OPTIONS)
        : new PeerCtor(PEER_OPTIONS);

      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(val);
      };

      const timer = setTimeout(() => {
        try {
          peer.destroy();
        } catch {
          // ignore
        }
        done(reject, new Error('Сервер подключения не ответил — проверьте интернет'));
      }, timeoutMs);

      peer.once('open', () => done(resolve, peer));
      peer.once('error', (err) => {
        try {
          peer.destroy();
        } catch {
          // ignore
        }
        const wrapped = new Error(
          err?.type === 'unavailable-id'
            ? 'Код комнаты занят, пробуем снова…'
            : 'Ошибка P2P-подключения — проверьте интернет'
        );
        wrapped.peerType = err?.type;
        done(reject, wrapped);
      });
    });
  }
}
