import { createRoomData, generateRoomCode, normalizeRoom } from './engine.js';
import { executeRoomCommand } from './commands.js';
import { getActiveFirebaseConfig } from './firebase-config.js';
import { P2PBackend } from './p2p.js';
import { makeError } from './i18n.js';

const FIREBASE_VERSION = '10.14.1';
const LOCAL_STORAGE_PREFIX = 'poker_babi_local_room_v1_';
const LOCAL_UID_KEY = 'poker_babi_local_uid_v1';
const MAX_SAVED_LOCAL_ROOMS = 6;

const memoryFallback = new Map();
const memoryFallbackKeys = new Set();

function safeGetItem(key) {
  if (memoryFallbackKeys.has(key)) {
    return memoryFallback.has(key) ? memoryFallback.get(key) : null;
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryFallback.has(key) ? memoryFallback.get(key) : null;
  }
}

function safeSetItem(key, val) {
  const str = String(val);
  try {
    localStorage.setItem(key, str);
    memoryFallbackKeys.delete(key);
    memoryFallback.delete(key);
  } catch {
    memoryFallback.set(key, str);
    memoryFallbackKeys.add(key);
  }
}

function safeRemoveItem(key) {
  memoryFallbackKeys.delete(key);
  memoryFallback.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function pruneLocalRooms(keepCode) {
  try {
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LOCAL_STORAGE_PREFIX) && k !== LOCAL_STORAGE_PREFIX + keepCode) {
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
    if (entries.length >= MAX_SAVED_LOCAL_ROOMS) {
      entries.sort((a, b) => a.updatedAt - b.updatedAt);
      const toDrop = entries.length - MAX_SAVED_LOCAL_ROOMS + 1;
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

function getOrCreateLocalUid() {
  let uid = safeGetItem(LOCAL_UID_KEY);
  if (!uid) {
    uid = 'local_' + Math.random().toString(36).slice(2, 10);
    safeSetItem(LOCAL_UID_KEY, uid);
  }
  return uid;
}

export function hasSavedLocalRoom(code) {
  if (!code) return false;
  return Boolean(safeGetItem(LOCAL_STORAGE_PREFIX + String(code).trim().toUpperCase()));
}

/**
 * Single-device Pass-and-Play / Local Table backend (zero network needed).
 */
export class LocalTableBackend {
  constructor() {
    this.mode = 'local';
    this.uid = getOrCreateLocalUid();
    this.roomCode = null;
    this.room = null;
    this.stateCb = null;
    this.statusCb = null;
    this.closedCb = null;
  }

  getUid() {
    return this.uid;
  }

  setActiveUid(uid) {
    this.uid = uid;
  }

  getStatus() {
    return {
      state: 'connected',
      statusKey: 'conn.local',
      statusParams: {},
      label: 'Один телефон',
      peersOnline: 0,
      brokersOnline: 0,
      brokersTotal: 0,
      wakeLocked: false
    };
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

  _key(code) {
    return LOCAL_STORAGE_PREFIX + String(code || '').trim().toUpperCase();
  }

  _read(code) {
    if (!code) return null;
    const raw = safeGetItem(this._key(code));
    if (!raw) return null;
    try {
      return normalizeRoom(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  _write(code, room) {
    if (room === null) {
      safeRemoveItem(this._key(code));
    } else {
      pruneLocalRooms(String(code).trim().toUpperCase());
      safeSetItem(this._key(code), JSON.stringify(sanitize(room)));
    }
    this.room = room ? normalizeRoom(room) : null;
    if (this.stateCb) this.stateCb(this.room);
  }

  async createRoom(hostName) {
    let code = generateRoomCode();
    let tries = 0;
    while (this._read(code) && tries < 25) {
      code = generateRoomCode();
      tries++;
    }
    if (this._read(code)) {
      code = code + Math.floor(Math.random() * 9);
    }
    this.roomCode = code;
    const room = createRoomData(code, this.uid, hostName);
    this._write(code, room);
    if (this.statusCb) this.statusCb(this.getStatus());
    return room;
  }

  async resumeHostRoom(code) {
    const upper = String(code || '').trim().toUpperCase();
    const room = this._read(upper);
    if (!room) throw makeError('ROOM_NOT_FOUND', `Комната ${upper} не найдена`, { code: upper });
    this.roomCode = upper;
    this.uid = room.hostUid;
    this.room = room;
    if (this.statusCb) this.statusCb(this.getStatus());
    if (this.stateCb) this.stateCb(room);
    return room;
  }

  async joinRoom(code, name) {
    const upper = String(code || '').trim().toUpperCase();
    const room = this._read(upper);
    if (!room) throw makeError('ROOM_NOT_FOUND', `Комната ${upper} не найдена`, { code: upper });
    this.roomCode = upper;
    const next = executeRoomCommand(room, this.uid, 'join', { name });
    this._write(upper, next);
    if (this.statusCb) this.statusCb(this.getStatus());
    return next;
  }

  async dispatch(command, payload = {}, overrideActorUid = null) {
    if (!this.roomCode) throw makeError('ROOM_NOT_FOUND', 'Комната не найдена', { code: '' });
    const current = this._read(this.roomCode);
    if (!current) throw makeError('ROOM_NOT_FOUND', 'Комната не найдена', { code: this.roomCode });
    const actor = overrideActorUid || this.uid;
    const next = executeRoomCommand(current, actor, command, payload);
    this._write(this.roomCode, next);
    return next;
  }

  closeRoomAsHost() {
    if (this.roomCode) {
      safeRemoveItem(this._key(this.roomCode));
    }
    this.destroy();
  }

  destroy() {
    this.roomCode = null;
    this.room = null;
  }
}

/**
 * Optional Firebase Realtime Database backend (used only if firebaseConfig is explicitly set).
 */
export class FirebaseRtdbBackend {
  constructor(config) {
    this.mode = 'firebase';
    this.config = config;
    this.uid = null;
    this.roomCode = null;
    this.room = null;
    this.app = null;
    this.auth = null;
    this.db = null;
    this.fbDb = null;
    this.unsub = null;
    this._initPromise = null;
    this.stateCb = null;
    this.statusCb = null;
    this.closedCb = null;
  }

  getUid() {
    return this.uid;
  }

  getStatus() {
    return {
      state: 'connected',
      statusKey: 'conn.firebase',
      statusParams: {},
      label: 'Firebase',
      peersOnline: 0,
      brokersOnline: 1,
      brokersTotal: 1,
      wakeLocked: false
    };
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

  async _init() {
    if (this.uid) return this.uid;
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      const [fbApp, fbAuth, fbDb] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-database.js`)
      ]);
      this.fbDb = fbDb;
      const existingApps = fbApp.getApps();
      this.app = existingApps.length > 0 ? existingApps[0] : fbApp.initializeApp(this.config);
      this.auth = fbAuth.getAuth(this.app);
      this.db = fbDb.getDatabase(this.app);
      if (!this.auth.currentUser) {
        const cred = await fbAuth.signInAnonymously(this.auth);
        this.uid = cred.user.uid;
      } else {
        this.uid = this.auth.currentUser.uid;
      }
      return this.uid;
    })();
    try {
      return await this._initPromise;
    } finally {
      this._initPromise = null;
    }
  }

  _roomRef(code) {
    return this.fbDb.ref(this.db, `rooms/${String(code || '').trim().toUpperCase()}`);
  }

  _subscribe(code) {
    if (this.unsub) this.unsub();
    this.roomCode = String(code || '').trim().toUpperCase();
    this.unsub = this.fbDb.onValue(
      this._roomRef(this.roomCode),
      (snap) => {
        if (!snap.exists()) {
          if (this.closedCb) this.closedCb(makeError('HOST_CLOSED_ROOM', 'Комната закрыта'));
          return;
        }
        this.room = normalizeRoom(snap.val());
        if (this.stateCb) this.stateCb(this.room);
      },
      (err) => {
        if (this.closedCb) this.closedCb(err || makeError('CONN_CLOSED', 'Connection error'));
      }
    );
    if (this.statusCb) this.statusCb(this.getStatus());
  }

  async createRoom(hostName) {
    await this._init();
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = generateRoomCode();
      const roomData = sanitize(createRoomData(code, this.uid, hostName));
      const res = await this.fbDb.runTransaction(this._roomRef(code), (cur) =>
        cur !== null ? undefined : roomData
      );
      if (res.committed) {
        const created = normalizeRoom(res.snapshot.val());
        this.room = created;
        this._subscribe(code);
        if (this.stateCb) this.stateCb(created);
        return created;
      }
    }
    throw makeError('ACTION_FAILED', 'Не удалось создать комнату');
  }

  async resumeHostRoom(code) {
    await this._init();
    const upper = String(code || '').trim().toUpperCase();
    const snap = await this.fbDb.get(this._roomRef(upper));
    if (!snap.exists()) throw makeError('ROOM_NOT_FOUND', `Комната ${upper} не найдена`, { code: upper });
    const room = normalizeRoom(snap.val());
    if (room.hostUid !== this.uid) {
      throw makeError('HOST_ONLY', 'Эта комната принадлежит другому ведущему');
    }
    this.room = room;
    this._subscribe(upper);
    if (this.stateCb) this.stateCb(room);
    return room;
  }

  async joinRoom(code, name) {
    await this._init();
    const upper = String(code || '').trim().toUpperCase();
    const snap = await this.fbDb.get(this._roomRef(upper));
    if (!snap.exists()) throw makeError('ROOM_NOT_FOUND', `Комната ${upper} не найдена`, { code: upper });
    const existing = normalizeRoom(snap.val());
    let finalRoom = existing;
    if (!existing.state.players.some((p) => p.uid === this.uid)) {
      finalRoom = await this._runTx(upper, (r) => executeRoomCommand(r, this.uid, 'join', { name }));
    }
    this.room = finalRoom;
    this._subscribe(upper);
    if (this.stateCb) this.stateCb(finalRoom);
    return finalRoom;
  }

  async _runTx(code, mutator) {
    let capturedErr = null;
    const res = await this.fbDb.runTransaction(this._roomRef(code), (cur) => {
      if (cur === null) {
        capturedErr = makeError('ROOM_NOT_FOUND', `Комната ${code} не найдена`, { code });
        return undefined;
      }
      try {
        capturedErr = null;
        const next = mutator(normalizeRoom(cur));
        return next === null ? null : sanitize(next);
      } catch (err) {
        capturedErr = err;
        return undefined;
      }
    });
    if (capturedErr) throw capturedErr;
    if (!res.committed) throw makeError('TX_CONFLICT', 'Комната изменилась — повторите действие');
    return normalizeRoom(res.snapshot.val());
  }

  async dispatch(command, payload = {}) {
    await this._init();
    if (!this.roomCode) throw makeError('ROOM_NOT_FOUND', 'Комната не найдена', { code: '' });
    return this._runTx(this.roomCode, (r) => executeRoomCommand(r, this.uid, command, payload));
  }

  closeRoomAsHost() {
    if (this.roomCode && this.fbDb && this.db) {
      try {
        this.fbDb.remove(this._roomRef(this.roomCode));
      } catch {
        // ignore
      }
    }
    this.destroy();
  }

  destroy() {
    if (this.unsub) {
      this.unsub();
      this.unsub = null;
    }
    this.roomCode = null;
    this.room = null;
  }
}

export function createBackend(mode = 'p2p') {
  if (mode === 'local') {
    return new LocalTableBackend();
  }
  if (mode === 'firebase') {
    const cfg = getActiveFirebaseConfig();
    if (cfg) return new FirebaseRtdbBackend(cfg);
  }
  return new P2PBackend();
}
