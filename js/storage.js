import {
  createRoomData,
  generateRoomCode,
  normalizeRoom
} from './engine.js';
import { getActiveFirebaseConfig } from './firebase-config.js';

const FIREBASE_VERSION = '10.14.1';
const DEMO_STORAGE_PREFIX = 'poker_babi_demo_room_';
const DEMO_UID_KEY = 'poker_babi_demo_uid';

function sanitizeForFirebase(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getOrCreateDemoUid() {
  let uid = localStorage.getItem(DEMO_UID_KEY);
  if (!uid) {
    uid = 'demo_' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(DEMO_UID_KEY, uid);
  }
  return uid;
}

/**
 * Local demo storage (no Firebase required) — supports same-device testing and multi-tab sync.
 */
class LocalDemoBackend {
  constructor() {
    this.mode = 'demo';
    this.uid = getOrCreateDemoUid();
    this.channel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('poker_babi_demo_sync')
      : null;
    this.listeners = new Map();

    if (this.channel) {
      this.channel.onmessage = (ev) => {
        const { roomCode } = ev.data || {};
        if (roomCode) this._notify(roomCode);
      };
    }
    window.addEventListener('storage', (ev) => {
      if (ev.key && ev.key.startsWith(DEMO_STORAGE_PREFIX)) {
        const code = ev.key.slice(DEMO_STORAGE_PREFIX.length);
        this._notify(code);
      }
    });
  }

  async init() {
    return this.uid;
  }

  setActiveUid(uid) {
    this.uid = uid;
  }

  getUid() {
    return this.uid;
  }

  _key(code) {
    return DEMO_STORAGE_PREFIX + code.toUpperCase();
  }

  _read(code) {
    const raw = localStorage.getItem(this._key(code));
    if (!raw) return null;
    try {
      return normalizeRoom(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  _write(code, room) {
    if (room === null) {
      localStorage.removeItem(this._key(code));
    } else {
      localStorage.setItem(this._key(code), JSON.stringify(sanitizeForFirebase(room)));
    }
    this._notify(code);
    if (this.channel) {
      this.channel.postMessage({ roomCode: code.toUpperCase() });
    }
  }

  _notify(code) {
    const upper = code.toUpperCase();
    const cbs = this.listeners.get(upper);
    if (!cbs) return;
    const room = this._read(upper);
    cbs.forEach((cb) => cb(room));
  }

  async createRoom(hostName) {
    let code = generateRoomCode();
    let tries = 0;
    while (this._read(code) && tries < 10) {
      code = generateRoomCode();
      tries++;
    }
    const room = createRoomData(code, this.uid, hostName);
    this._write(code, room);
    return room;
  }

  async getRoom(code) {
    return this._read(code.toUpperCase());
  }

  subscribeRoom(code, callback) {
    const upper = code.toUpperCase();
    if (!this.listeners.has(upper)) {
      this.listeners.set(upper, new Set());
    }
    this.listeners.get(upper).add(callback);
    // Emit immediately
    callback(this._read(upper));
    return () => {
      const set = this.listeners.get(upper);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.listeners.delete(upper);
      }
    };
  }

  async updateRoom(code, mutatorFn) {
    const upper = code.toUpperCase();
    const current = this._read(upper);
    if (!current) throw new Error('Комната не найдена');
    const next = mutatorFn(current);
    this._write(upper, next);
    return next;
  }
}

/**
 * Real Firebase Realtime Database + Anonymous Auth backend (loaded via official ESM CDN).
 */
class FirebaseRtdbBackend {
  constructor(config) {
    this.mode = 'firebase';
    this.config = config;
    this.uid = null;
    this.app = null;
    this.auth = null;
    this.db = null;
    this.fbDb = null;
  }

  async init() {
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

  getUid() {
    return this.uid;
  }

  _roomRef(code) {
    return this.fbDb.ref(this.db, `rooms/${code.toUpperCase()}`);
  }

  async createRoom(hostName) {
    await this.init();
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = generateRoomCode();
      const roomRef = this._roomRef(code);
      const roomData = sanitizeForFirebase(createRoomData(code, this.uid, hostName));

      const result = await this.fbDb.runTransaction(roomRef, (current) => {
        if (current !== null) {
          return; // Abort and retry another code
        }
        return roomData;
      });

      if (result.committed) {
        return normalizeRoom(result.snapshot.val());
      }
    }
    throw new Error('Не удалось создать комнату — попробуйте ещё раз');
  }

  async getRoom(code) {
    await this.init();
    const snap = await this.fbDb.get(this._roomRef(code));
    if (!snap.exists()) return null;
    return normalizeRoom(snap.val());
  }

  subscribeRoom(code, callback, onError) {
    const roomRef = this._roomRef(code);
    const unsubscribe = this.fbDb.onValue(
      roomRef,
      (snap) => {
        callback(snap.exists() ? normalizeRoom(snap.val()) : null);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
    return unsubscribe;
  }

  async updateRoom(code, mutatorFn) {
    await this.init();
    const roomRef = this._roomRef(code);
    let capturedError = null;

    const result = await this.fbDb.runTransaction(roomRef, (current) => {
      if (current === null) {
        return current;
      }
      try {
        capturedError = null;
        const next = mutatorFn(normalizeRoom(current));
        return next === null ? null : sanitizeForFirebase(next);
      } catch (err) {
        capturedError = err;
        return; // Abort transaction cleanly
      }
    });

    if (capturedError) {
      throw capturedError;
    }
    if (!result.committed) {
      throw new Error('Комната не найдена или изменилась — повторите действие');
    }
    return normalizeRoom(result.snapshot.val());
  }
}

export function createBackend(forceDemo = false) {
  if (!forceDemo) {
    const cfg = getActiveFirebaseConfig();
    if (cfg) {
      return new FirebaseRtdbBackend(cfg);
    }
  }
  return new LocalDemoBackend();
}
