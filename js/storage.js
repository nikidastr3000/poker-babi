import { createRoomData, generateRoomCode, normalizeRoom } from './engine.js';
import { executeRoomCommand } from './commands.js';
import { getActiveFirebaseConfig } from './firebase-config.js';
import { P2PBackend } from './p2p.js';

const FIREBASE_VERSION = '10.14.1';
const LOCAL_STORAGE_PREFIX = 'poker_babi_local_room_v1_';
const LOCAL_UID_KEY = 'poker_babi_local_uid_v1';

const memoryFallback = new Map();

function safeGetItem(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryFallback.has(key) ? memoryFallback.get(key) : null;
  }
}

function safeSetItem(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    memoryFallback.set(key, String(val));
  }
}

function safeRemoveItem(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    memoryFallback.delete(key);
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
    return { state: 'connected', label: 'Один телефон', peersOnline: 0, wakeLocked: false };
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
    return LOCAL_STORAGE_PREFIX + code.toUpperCase();
  }

  _read(code) {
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
      safeSetItem(this._key(code), JSON.stringify(sanitize(room)));
    }
    this.room = room ? normalizeRoom(room) : null;
    if (this.stateCb) this.stateCb(this.room);
  }

  async createRoom(hostName) {
    let code = generateRoomCode();
    let tries = 0;
    while (this._read(code) && tries < 10) {
      code = generateRoomCode();
      tries++;
    }
    this.roomCode = code;
    const room = createRoomData(code, this.uid, hostName);
    this._write(code, room);
    if (this.statusCb) this.statusCb(this.getStatus());
    return room;
  }

  async resumeHostRoom(code) {
    const upper = code.toUpperCase();
    const room = this._read(upper);
    if (!room) throw new Error(`Комната ${upper} не найдена`);
    this.roomCode = upper;
    this.uid = room.hostUid;
    this.room = room;
    if (this.statusCb) this.statusCb(this.getStatus());
    if (this.stateCb) this.stateCb(room);
    return room;
  }

  async joinRoom(code, name) {
    const upper = code.toUpperCase();
    const room = this._read(upper);
    if (!room) throw new Error(`Комната ${upper} не найдена`);
    this.roomCode = upper;
    const next = executeRoomCommand(room, this.uid, 'join', { name });
    this._write(upper, next);
    return next;
  }

  async dispatch(command, payload = {}, overrideActorUid = null) {
    const current = this._read(this.roomCode);
    if (!current) throw new Error('Комната не найдена');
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
    this.stateCb = null;
    this.statusCb = null;
    this.closedCb = null;
  }

  getUid() {
    return this.uid;
  }

  getStatus() {
    return { state: 'connected', label: 'Firebase', peersOnline: 0, wakeLocked: false };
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
  }

  _roomRef(code) {
    return this.fbDb.ref(this.db, `rooms/${code.toUpperCase()}`);
  }

  _subscribe(code) {
    if (this.unsub) this.unsub();
    this.roomCode = code.toUpperCase();
    this.unsub = this.fbDb.onValue(this._roomRef(this.roomCode), (snap) => {
      if (!snap.exists()) {
        if (this.closedCb) this.closedCb('Комната закрыта');
        return;
      }
      this.room = normalizeRoom(snap.val());
      if (this.stateCb) this.stateCb(this.room);
    });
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
        this._subscribe(code);
        return normalizeRoom(res.snapshot.val());
      }
    }
    throw new Error('Не удалось создать комнату');
  }

  async resumeHostRoom(code) {
    await this._init();
    const snap = await this.fbDb.get(this._roomRef(code));
    if (!snap.exists()) throw new Error(`Комната ${code} не найдена`);
    this._subscribe(code);
    return normalizeRoom(snap.val());
  }

  async joinRoom(code, name) {
    await this._init();
    const upper = code.trim().toUpperCase();
    const snap = await this.fbDb.get(this._roomRef(upper));
    if (!snap.exists()) throw new Error(`Комната ${upper} не найдена`);
    const existing = normalizeRoom(snap.val());
    if (!existing.state.players.some((p) => p.uid === this.uid)) {
      await this._runTx(upper, (r) => executeRoomCommand(r, this.uid, 'join', { name }));
    }
    this._subscribe(upper);
    return this.room || existing;
  }

  async _runTx(code, mutator) {
    let capturedErr = null;
    const res = await this.fbDb.runTransaction(this._roomRef(code), (cur) => {
      if (cur === null) return cur;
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
    if (!res.committed) throw new Error('Комната изменилась — повторите действие');
    return normalizeRoom(res.snapshot.val());
  }

  async dispatch(command, payload = {}) {
    await this._init();
    return this._runTx(this.roomCode, (r) => executeRoomCommand(r, this.uid, command, payload));
  }

  closeRoomAsHost() {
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
