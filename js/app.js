import {
  ALCOHOL_PORTION_LIMIT,
  BIG_BLIND,
  SMALL_BLIND,
  STARTING_CHIPS,
  STREETS,
  getAvailableActions
} from './engine.js';
import { createBackend, hasSavedLocalRoom } from './storage.js';
import { getSavedHostRoom } from './p2p.js';
import { renderQrSvg } from './qr.js';
import { getDareByIndex } from './dares.js';
import {
  SUPPORTED_LANGS,
  formatError,
  formatLogEntry,
  formatPotLabel,
  getLang,
  getSampleNames,
  setLang,
  syncDocumentMeta,
  t,
  tp
} from './i18n.js';

const SESSION_KEY = 'poker_babi_session_v2';
const SOUND_KEY = 'poker_babi_sound_v1';
const THEME_KEY = 'poker_babi_theme_v1';
const SUPPORTED_THEMES = ['kawaii', 'kawaii-night', 'cardroom'];

const THEME_META = {
  kawaii: {
    color: '#fff5f8',
    chipBg: '#ff5c8a',
    chipRing: '#ffffff',
    chipInner: '#fff5f8',
    chipInk: '#3b1d2e',
    qrBg: '#fffafc',
    qrFg: '#3b1d2e'
  },
  'kawaii-night': {
    color: '#19101c',
    chipBg: '#ff74a4',
    chipRing: '#fdf2f7',
    chipInner: '#241729',
    chipInk: '#fdf2f7',
    qrBg: '#fdf2f7',
    qrFg: '#241729'
  },
  cardroom: {
    color: '#0b1612',
    chipBg: '#d8a34a',
    chipRing: '#f3eee2',
    chipInner: '#0b1612',
    chipInk: '#f3eee2',
    qrBg: '#f5f1e6',
    qrFg: '#0c261d'
  }
};

// Safe storage helpers (Safari Private Mode & restricted WebViews)
const memoryPrefs = new Map();

function safeGetPref(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryPrefs.has(key) ? memoryPrefs.get(key) : null;
  }
}

function safeSetPref(key, val) {
  memoryPrefs.set(key, String(val));
  try {
    localStorage.setItem(key, String(val));
  } catch {
    // ignore
  }
}

function safeRemovePref(key) {
  memoryPrefs.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function loadTheme() {
  const saved = safeGetPref(THEME_KEY);
  return SUPPORTED_THEMES.includes(saved) ? saved : 'kawaii';
}

function applyTheme(theme) {
  const next = SUPPORTED_THEMES.includes(theme) ? theme : 'kawaii';
  ui.theme = next;
  safeSetPref(THEME_KEY, next);
  document.documentElement.setAttribute('data-theme', next);
  const meta = THEME_META[next];
  const themeColorEl = document.querySelector('meta[name="theme-color"]');
  if (themeColorEl) themeColorEl.setAttribute('content', meta.color);
  const fav = document.getElementById('app-favicon');
  if (fav) {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='30' fill='${meta.chipBg}'/><circle cx='32' cy='32' r='25.5' fill='none' stroke='${meta.chipRing}' stroke-width='4' stroke-dasharray='7 6.5' stroke-dashoffset='2'/><circle cx='32' cy='32' r='20' fill='${meta.chipInner}'/><text x='32' y='39' text-anchor='middle' font-family='monospace' font-size='19' font-weight='800' fill='${meta.chipInk}'>20</text></svg>`;
    fav.setAttribute('href', `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
}

// Inline SVG icons (stroke-only, inherits currentColor, zero emojis)
const ICONS = {
  undo: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`,
  soundOn: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/></svg>`,
  soundOff: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
  log: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
  settings: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  qr: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v3M14 20h6"/></svg>`,
  copy: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  edit: `<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
  close: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  up: `<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`,
  down: `<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  cards: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="12" height="16" rx="2"/><path d="M9 3h10a2 2 0 0 1 2 2v12"/></svg>`,
  wifi: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>`,
  phone: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`,
  refresh: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`
};

function renderBrandChipSvg() {
  const meta = THEME_META[ui.theme] || THEME_META.kawaii;
  const sparkle = ui.theme === 'cardroom'
    ? ''
    : `<circle cx="52" cy="12" r="2.6" fill="${meta.chipBg}" opacity="0.85"/><circle cx="11" cy="52" r="2" fill="${meta.chipBg}" opacity="0.7"/>`;
  return `<svg class="brand-chip" viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="29" fill="${meta.chipBg}"/>
    <circle cx="32" cy="32" r="24.5" fill="none" stroke="${meta.chipRing}" stroke-width="4" stroke-dasharray="7 6.5" stroke-dashoffset="2"/>
    <circle cx="32" cy="32" r="19" fill="${meta.chipInner}"/>
    <text x="32" y="38.5" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="17" font-weight="800" fill="${meta.chipInk}">20</text>
    ${sparkle}
  </svg>`;
}

const appEl = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');
const toastContainer = document.getElementById('toast-container');

function getUrlRoomCode() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room') || '';
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4);
}

const initialUrlCode = getUrlRoomCode();

const ui = {
  theme: loadTheme(),
  backend: null,
  backendMode: 'p2p',
  room: null,
  roomCode: null,
  playerName: '',
  joinCode: initialUrlCode,
  homeTab: initialUrlCode ? 'join' : 'create',
  homeMode: 'p2p',
  homeError: null,
  canReclaimName: false,
  rulesOpen: false,

  connecting: false,
  connectingCode: '',
  connectingAction: 'join', // 'create' | 'join' | 'resume'
  connectAttemptId: 0,

  busy: false,
  reconnectingNow: false,
  connStatus: { state: 'idle', statusKey: 'conn.opening', statusParams: {}, label: '', peersOnline: 0, brokersOnline: 0, brokersTotal: 2 },

  // Local mode
  localAddName: '',
  localAutoFollow: true,

  // Lobby
  manualAddName: '',
  manualAddOpen: false,

  // Betting & transient guards
  raiseOpen: false,
  raiseValue: 0,
  allInArmed: false,
  callAllInArmed: false,
  foldArmed: false,
  armTimer: null,
  hostProxyOpen: false,
  dockGuardUntil: 0,

  // Showdown
  potWinners: {},

  // Modals
  activeModal: null, // { type: 'qr'|'log'|'settings'|'penalty'|'rename'|'confirm', ... }
  renderedModalKey: null,
  renameDraft: '',
  renameError: null,
  dismissedPenaltyKeys: new Set(),

  // Tracking previous state transitions
  prevPhase: null,
  prevHand: null,
  prevStreet: null,
  prevTurn: null,
  lastNotifiedTurnKey: null,
  lastViewKey: null,

  soundEnabled: safeGetPref(SOUND_KEY) !== '0'
};

// Apply initial theme & language metadata
applyTheme(ui.theme);
syncDocumentMeta(getLang());

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==================== AUDIO (iOS Safari Safe) ====================

let audioCtx = null;

function ensureAudioContext() {
  if (!audioCtx) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    } catch {
      audioCtx = null;
    }
  }
  return audioCtx;
}

async function unlockAudio() {
  const ctx = ensureAudioContext();
  if (!ctx) return null;
  if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
    try {
      await ctx.resume();
    } catch {
      // ignore
    }
  }
  return ctx;
}

window.addEventListener('touchend', () => { if (ui.soundEnabled) unlockAudio(); }, { passive: true });
window.addEventListener('click', () => { if (ui.soundEnabled) unlockAudio(); }, { passive: true });

function playTone(freq, duration = 0.09, delay = 0, gainVal = 0.055, type = 'triangle') {
  if (!ui.soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
  try {
    const start = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainVal, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  } catch {
    // ignore
  }
}

function playTurnCue() {
  playTone(587.33, 0.08, 0, 0.05);
  playTone(880, 0.12, 0.11, 0.055);
  if (navigator.vibrate) {
    try { navigator.vibrate([35, 30, 35]); } catch { /* ignore */ }
  }
}

function playDealCue() {
  playTone(523.25, 0.07, 0, 0.045, 'sine');
  playTone(659.25, 0.08, 0.07, 0.045, 'sine');
  playTone(783.99, 0.11, 0.14, 0.05, 'sine');
}

function playShowdownCue() {
  playTone(440, 0.09, 0, 0.05, 'triangle');
  playTone(554.37, 0.09, 0.08, 0.05, 'triangle');
  playTone(659.25, 0.16, 0.16, 0.06, 'triangle');
}

// ==================== TOASTS (max 2 stacked) ====================

function showToast(message, kind = 'info', duration = 3000) {
  if (!toastContainer || !message) return;
  while (toastContainer.children.length >= 2) {
    toastContainer.removeChild(toastContainer.firstChild);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind === 'error' ? 'toast-error' : kind === 'success' ? 'toast-success' : ''}`;
  el.textContent = message;
  el.addEventListener('click', () => el.remove());
  toastContainer.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.remove();
  }, duration);
}

// ==================== SESSION & HELPERS ====================

function loadSession() {
  try {
    const raw = safeGetPref(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(data) {
  safeSetPref(SESSION_KEY, JSON.stringify(data));
}

function clearSession() {
  safeRemovePref(SESSION_KEY);
}

function canResumeSavedSession() {
  const s = loadSession();
  if (!s || !s.roomCode) return null;
  // Hide resume bar if user explicitly opened a DIFFERENT ?room= invite link
  const urlCode = getUrlRoomCode();
  if (urlCode && urlCode !== s.roomCode) return null;
  if (s.mode === 'local') {
    return hasSavedLocalRoom(s.roomCode) ? s : null;
  }
  if (s.role === 'host' && !getSavedHostRoom(s.roomCode)) {
    return null;
  }
  return s;
}

function myUid() {
  return ui.backend?.getUid() || null;
}

function isHost() {
  if (ui.backendMode === 'local') return Boolean(ui.room);
  const uid = myUid();
  return Boolean(ui.room && uid && ui.room.hostUid === uid);
}

function getConnLabel() {
  const st = ui.connStatus || {};
  if (st.statusKey) {
    return t(st.statusKey, st.statusParams || {});
  }
  return st.label || '';
}

function getPenaltyKey(pen) {
  return `${pen.uid}:${pen.type}:${pen.safeMode ? 'safe' : 'norm'}`;
}

function clearArmTimers() {
  if (ui.armTimer) {
    clearTimeout(ui.armTimer);
    ui.armTimer = null;
  }
  ui.allInArmed = false;
  ui.callAllInArmed = false;
  ui.foldArmed = false;
}

function armButton(field) {
  clearArmTimers();
  ui[field] = true;
  render();
  ui.armTimer = setTimeout(() => {
    ui[field] = false;
    ui.armTimer = null;
    render();
  }, 3500);
}

function updateConnectionUiInPlace() {
  const dot = appEl.querySelector('.conn-dot');
  const reconnBtn = appEl.querySelector('.reconn-badge');
  const statusEl = modalRoot.querySelector('[data-conn-label]');
  const brokersEl = modalRoot.querySelector('[data-brokers-label]');
  const isOnline = ui.connStatus.state === 'connected';
  const label = getConnLabel();

  if (dot) {
    dot.classList.toggle('reconnecting', !isOnline && ui.connStatus.state === 'reconnecting');
    dot.classList.toggle('connecting', ui.connStatus.state === 'connecting');
  }
  if (reconnBtn) {
    reconnBtn.classList.toggle('hidden', ui.backendMode !== 'p2p' || isOnline);
    reconnBtn.textContent = label || t('conn.reconnecting');
  }
  if (statusEl) statusEl.textContent = label;
  if (brokersEl && ui.backendMode === 'p2p') {
    brokersEl.textContent = t('modal.brokers_label', {
      online: ui.connStatus.brokersOnline || 0,
      total: ui.connStatus.brokersTotal || 2
    });
  }
}

function teardownBackend() {
  if (ui.backend) {
    try {
      ui.backend.destroy();
    } catch {
      // ignore
    }
    ui.backend = null;
  }
  clearArmTimers();
  ui.room = null;
  ui.roomCode = null;
  ui.connecting = false;
  ui.connectingCode = '';
  ui.raiseOpen = false;
  ui.raiseValue = 0;
  ui.hostProxyOpen = false;
  ui.potWinners = {};
  ui.activeModal = null;
  ui.renderedModalKey = null;
  ui.renameDraft = '';
  ui.renameError = null;
  ui.dismissedPenaltyKeys = new Set();
  ui.localAddName = '';
  ui.manualAddName = '';
  ui.manualAddOpen = false;
  ui.localAutoFollow = true;
  ui.prevPhase = null;
  ui.prevHand = null;
  ui.prevStreet = null;
  ui.prevTurn = null;
  ui.lastNotifiedTurnKey = null;
  ui.connStatus = { state: 'idle', statusKey: 'conn.opening', statusParams: {}, label: '', peersOnline: 0, brokersOnline: 0, brokersTotal: 2 };
  render();
}

function syncShowdownSelection(state) {
  if (!state || state.phase !== 'showdown' || !Array.isArray(state.pots)) {
    ui.potWinners = {};
    return;
  }
  const next = {};
  for (const pot of state.pots) {
    const prev = Array.isArray(ui.potWinners[pot.id]) ? ui.potWinners[pot.id] : [];
    const valid = prev.filter((id) => pot.eligibleUids.includes(id));
    next[pot.id] = valid;
  }
  ui.potWinners = next;
}

function createAndWireBackend(mode) {
  if (ui.backend) {
    try { ui.backend.destroy(); } catch { /* ignore */ }
  }
  ui.backendMode = mode;
  const backend = createBackend(mode);
  ui.backend = backend;

  backend.onStatus((st) => {
    ui.connStatus = st;
    if (ui.room) {
      updateConnectionUiInPlace();
    } else if (ui.connecting) {
      render();
    }
  });

  backend.onClosed((reason) => {
    clearSession();
    teardownBackend();
    showToast(reason ? formatError(reason) : t('err.HOST_CLOSED_ROOM'), 'error', 4500);
  });

  backend.onState((room) => {
    if (!room) return;
    ui.room = room;
    ui.roomCode = room.code;
    ui.connecting = false;
    ui.connectingCode = '';

    const state = room.state;

    // Auto-follow active player in Local mode (and host on deal/showdown/hand_over)
    if (ui.backendMode === 'local' && ui.localAutoFollow) {
      if (state.phase === 'betting' && state.turnUid) {
        backend.setActiveUid(state.turnUid);
      } else if (state.phase === 'deal' || state.phase === 'showdown' || state.phase === 'hand_over') {
        backend.setActiveUid(room.hostUid);
      }
    }

    const phaseChanged = ui.prevPhase !== state.phase;
    const handChanged = ui.prevHand !== state.handNumber;
    const streetChanged = ui.prevStreet !== state.street;
    const turnChanged = ui.prevTurn !== state.turnUid;

    if (phaseChanged || handChanged || streetChanged || turnChanged) {
      ui.raiseOpen = false;
      ui.raiseValue = 0;
      clearArmTimers();
      ui.hostProxyOpen = Boolean(
        isHost() &&
        ui.backendMode !== 'local' &&
        state.phase === 'betting' &&
        state.turnUid &&
        String(state.turnUid).startsWith('manual_')
      );
    }

    if (phaseChanged || handChanged || streetChanged) {
      // Prevent accidental double-tap firing the next button at the same coordinates
      ui.dockGuardUntil = Date.now() + 350;
    }

    // Audio cues for physical card opening & turns (visual prompt stays persistently inside .table-stage)
    if (ui.prevHand !== null && handChanged && state.handNumber > 0) {
      playDealCue();
    } else if (ui.prevPhase !== null && phaseChanged && state.phase === 'deal') {
      playDealCue();
    } else if (ui.prevPhase !== null && phaseChanged && state.phase === 'showdown') {
      playShowdownCue();
    }

    if (state.phase === 'betting' && state.turnUid === myUid() && ui.backendMode !== 'local') {
      const turnKey = `${state.handNumber}:${state.street}:${state.phase}:${state.turnUid}`;
      if (ui.lastNotifiedTurnKey !== turnKey) {
        ui.lastNotifiedTurnKey = turnKey;
        playTurnCue();
        if (ui.prevTurn !== null) {
          showToast(t('toast.your_turn'), 'success', 2000);
        }
      }
    }

    if (state.phase === 'showdown') {
      syncShowdownSelection(state);
    } else {
      ui.potWinners = {};
    }

    // Auto-open penalty modal for current player (non-colliding Set)
    const uid = myUid();
    const myPen = uid && state.pendingPenalties ? state.pendingPenalties[uid] : null;
    if (myPen && !ui.activeModal) {
      const pKey = getPenaltyKey(myPen);
      if (!ui.dismissedPenaltyKeys.has(pKey)) {
        ui.activeModal = { type: 'penalty', targetUid: uid };
      }
    } else if (ui.activeModal?.type === 'penalty') {
      const targetPen = state.pendingPenalties?.[ui.activeModal.targetUid];
      if (!targetPen) {
        ui.activeModal = null;
      }
    }

    ui.prevPhase = state.phase;
    ui.prevHand = state.handNumber;
    ui.prevStreet = state.street;
    ui.prevTurn = state.turnUid;

    render();
  });

  return backend;
}

// ==================== LOCKED ASYNC ACTIONS ====================

async function runLocked(fn, { onError } = {}) {
  if (ui.busy) return false;
  ui.busy = true;
  render();
  try {
    await fn();
    return true;
  } catch (err) {
    if (onError) {
      onError(err);
    } else {
      showToast(formatError(err), 'error', 4200);
    }
    return false;
  } finally {
    ui.busy = false;
    render();
  }
}

function isDockGuarded() {
  return Date.now() < ui.dockGuardUntil;
}

async function handleCreateRoom() {
  if (ui.busy) return;
  const name = ui.playerName.trim().slice(0, 20);
  if (!name) {
    ui.homeError = t('home.err_name');
    render();
    return;
  }
  ui.homeError = null;
  ui.canReclaimName = false;
  const mode = ui.homeMode;
  const attemptId = ++ui.connectAttemptId;
  ui.connecting = mode !== 'local';
  ui.connectingCode = '';
  ui.connectingAction = 'create';

  const backend = createAndWireBackend(mode);
  const ok = await runLocked(
    async () => {
      const room = await backend.createRoom(name);
      if (!room || attemptId !== ui.connectAttemptId) return;
      saveSession({ roomCode: room.code, playerName: name, role: 'host', mode });
      const url = new URL(window.location.href);
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url.toString());
    },
    {
      onError: (err) => {
        if (attemptId !== ui.connectAttemptId) return;
        ui.connecting = false;
        ui.homeError = formatError(err);
        teardownBackend();
      }
    }
  );
  if (!ok && attemptId === ui.connectAttemptId) ui.connecting = false;
}

async function handleJoinRoom(forceReclaim = false) {
  if (ui.busy) return;
  const name = ui.playerName.trim().slice(0, 20);
  const code = ui.joinCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4);
  if (!name) {
    ui.homeError = t('home.err_name');
    render();
    return;
  }
  if (code.length !== 4) {
    ui.homeError = t('home.err_code');
    render();
    return;
  }
  ui.homeError = null;
  ui.canReclaimName = false;
  const attemptId = ++ui.connectAttemptId;
  ui.connecting = true;
  ui.connectingCode = code;
  ui.connectingAction = 'join';

  const backend = createAndWireBackend('p2p');
  const ok = await runLocked(
    async () => {
      const room = await backend.joinRoom(code, name, { forceReclaim });
      if (!room || attemptId !== ui.connectAttemptId) return;
      saveSession({ roomCode: room.code, playerName: name, role: 'guest', mode: 'p2p' });
      const url = new URL(window.location.href);
      url.searchParams.set('room', room.code);
      window.history.replaceState({}, '', url.toString());
    },
    {
      onError: (err) => {
        if (attemptId !== ui.connectAttemptId) return;
        ui.connecting = false;
        ui.canReclaimName = err?.code === 'NAME_IN_USE';
        ui.homeError = formatError(err);
        teardownBackend();
      }
    }
  );
  if (!ok && attemptId === ui.connectAttemptId) ui.connecting = false;
}

async function handleResumeSession() {
  if (ui.busy) return;
  const s = canResumeSavedSession();
  if (!s) return;
  ui.playerName = s.playerName || '';
  ui.joinCode = s.roomCode;
  ui.homeError = null;
  ui.canReclaimName = false;
  const attemptId = ++ui.connectAttemptId;
  ui.connecting = s.mode !== 'local';
  ui.connectingCode = s.roomCode;
  ui.connectingAction = 'resume';

  const backend = createAndWireBackend(s.mode || 'p2p');
  const ok = await runLocked(
    async () => {
      if (s.role === 'host') {
        await backend.resumeHostRoom(s.roomCode);
      } else {
        await backend.joinRoom(s.roomCode, s.playerName, { forceReclaim: false });
      }
    },
    {
      onError: (err) => {
        if (attemptId !== ui.connectAttemptId) return;
        ui.connecting = false;
        ui.canReclaimName = err?.code === 'NAME_IN_USE';
        ui.homeError = formatError(err);
        if (err?.code === 'ROOM_NOT_FOUND' || err?.code === 'NO_SAVED_ROOM') {
          clearSession();
        }
        teardownBackend();
      }
    }
  );
  if (!ok && attemptId === ui.connectAttemptId) ui.connecting = false;
}

async function handleReconnectNow() {
  if (!ui.backend || ui.backendMode !== 'p2p' || ui.reconnectingNow) return;
  ui.reconnectingNow = true;
  updateConnectionUiInPlace();
  try {
    await ui.backend.reconnectNow();
    if (ui.connStatus.state === 'connected') {
      showToast(t('modal.reconnected'), 'success', 2200);
    }
  } finally {
    ui.reconnectingNow = false;
    updateConnectionUiInPlace();
  }
}

async function dispatchCmd(command, payload = {}, overrideActorUid = null) {
  if (!ui.backend) return;
  if (ui.backendMode === 'local') {
    await ui.backend.dispatch(command, payload, overrideActorUid);
  } else {
    await ui.backend.dispatch(command, payload);
  }
}

async function copyText(text, successMsg) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(successMsg || t('toast.copied'), 'success', 2000);
  } catch {
    showToast(t('toast.copy_fail'), 'error', 2400);
  }
}

// ==================== RENDERING ORCHESTRATION ====================

function render() {
  const hasTopbar = Boolean(ui.room);
  document.body.classList.toggle('has-topbar', hasTopbar);
  document.body.classList.toggle('modal-open', Boolean(ui.activeModal));

  const viewKey = ui.room
    ? (ui.room.state.phase === 'lobby' ? 'lobby' : 'table')
    : (ui.connecting ? 'connecting' : 'home');
  const viewChanged = ui.lastViewKey !== null && ui.lastViewKey !== viewKey;

  // Capture focus & scroll positions before DOM update
  const activeEl = document.activeElement;
  const activeId = activeEl && appEl.contains(activeEl) ? activeEl.id : null;
  const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
  const selEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;
  const prevScrollY = window.scrollY || 0;
  const prevDemoScrollLeft = appEl.querySelector('.demo-pills')?.scrollLeft || 0;
  const prevShowdownScrollTop = appEl.querySelector('.showdown-panel')?.scrollTop || 0;

  if (viewKey === 'home') {
    appEl.innerHTML = renderHome();
    bindHomeEvents();
  } else if (viewKey === 'connecting') {
    appEl.innerHTML = renderConnecting();
    bindConnectingEvents();
  } else if (viewKey === 'lobby') {
    appEl.innerHTML = renderLobby();
    bindCommonTopbarEvents();
    bindLobbyEvents();
  } else {
    appEl.innerHTML = renderTable();
    bindCommonTopbarEvents();
    bindTableEvents();
  }

  // Restore scroll cleanly (never use behavior:'instant' — breaks older iOS Safari)
  if (viewChanged) {
    window.scrollTo(0, 0);
  } else if (prevScrollY > 0 && ui.room) {
    window.scrollTo(0, prevScrollY);
  }

  const demoPills = appEl.querySelector('.demo-pills');
  if (demoPills && prevDemoScrollLeft > 0) demoPills.scrollLeft = prevDemoScrollLeft;

  const showdownPanel = appEl.querySelector('.showdown-panel');
  if (showdownPanel && prevShowdownScrollTop > 0) showdownPanel.scrollTop = prevShowdownScrollTop;

  if (activeId) {
    const restored = document.getElementById(activeId);
    if (restored && typeof restored.focus === 'function') {
      restored.focus({ preventScroll: true });
      if (selStart !== null && typeof restored.setSelectionRange === 'function') {
        try { restored.setSelectionRange(selStart, selEnd ?? selStart); } catch { /* ignore */ }
      }
    }
  }

  ui.lastViewKey = viewKey;
  renderModal();
}

// ==================== PREFERENCE SWITCHERS ====================

function renderPrefSwitchers() {
  const lang = getLang();
  const langBtns = SUPPORTED_LANGS.map((code) => {
    const active = code === lang ? 'active' : '';
    return `<button type="button" class="seg-mini-btn ${active}" data-set-lang="${code}">${code.toUpperCase()}</button>`;
  }).join('');

  const themeBtns = [
    ['kawaii', t('theme.kawaii')],
    ['kawaii-night', t('theme.kawaii_night')],
    ['cardroom', t('theme.cardroom')]
  ].map(([id, label]) => {
    const active = id === ui.theme ? 'active' : '';
    return `<button type="button" class="seg-mini-btn ${active}" data-set-theme="${id}">${escapeHtml(label)}</button>`;
  }).join('');

  return `
    <div class="pref-bar">
      <div class="seg-mini" role="group" aria-label="${escapeHtml(t('lang.label'))}">${langBtns}</div>
      <div class="seg-mini" role="group" aria-label="${escapeHtml(t('theme.label'))}">${themeBtns}</div>
    </div>
  `;
}

function bindPrefSwitcherEvents(rootEl) {
  rootEl.querySelectorAll('[data-set-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextLang = btn.getAttribute('data-set-lang');
      setLang(nextLang);
      ui.homeError = null;
      ui.renderedModalKey = null;
      render();
    });
  });
  rootEl.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTheme = btn.getAttribute('data-set-theme');
      applyTheme(nextTheme);
      ui.renderedModalKey = null;
      render();
    });
  });
}

// ==================== HOME & CONNECTING VIEWS ====================

function renderHome() {
  const resume = canResumeSavedSession();
  const resumeHtml = resume
    ? `
      <div class="resume-bar">
        <div>
          <div class="resume-title">${escapeHtml(t('home.resume_title', { code: resume.roomCode }))}</div>
          <div class="resume-meta">${escapeHtml(t('home.resume_meta', {
            name: resume.playerName || t('common.player'),
            mode: resume.mode === 'local' ? t('home.mode_local') : t('home.mode_p2p')
          }))}</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-resume-session" ${ui.busy ? 'disabled' : ''}>
          ${escapeHtml(t('home.resume_btn'))}
        </button>
      </div>
    `
    : '';

  const isCreate = ui.homeTab === 'create';
  const createModeHtml = isCreate
    ? `
      <div class="mode-pills" role="group">
        <button type="button" class="mode-pill ${ui.homeMode === 'p2p' ? 'active' : ''}" data-home-mode="p2p">
          ${ICONS.wifi} ${escapeHtml(t('home.mode_p2p'))}
        </button>
        <button type="button" class="mode-pill ${ui.homeMode === 'local' ? 'active' : ''}" data-home-mode="local">
          ${ICONS.phone} ${escapeHtml(t('home.mode_local'))}
        </button>
      </div>
    `
    : `
      <div class="field">
        <label class="field-label" for="input-code">${escapeHtml(t('home.code_label'))}</label>
        <input
          id="input-code"
          class="input input-code"
          type="text"
          maxlength="4"
          autocomplete="off"
          autocapitalize="characters"
          inputmode="text"
          placeholder="${escapeHtml(t('home.code_placeholder'))}"
          value="${escapeHtml(ui.joinCode)}"
        />
      </div>
    `;

  const errorHtml = ui.homeError
    ? `<div class="form-error" role="alert">${escapeHtml(ui.homeError)}</div>`
    : '';

  const reclaimBtnHtml = ui.canReclaimName && !isCreate
    ? `<button type="button" class="btn btn-warn-soft btn-block" id="btn-reclaim-seat" ${ui.busy ? 'disabled' : ''}>
        ${escapeHtml(t('home.reclaim_btn', { name: ui.playerName.trim() }))}
      </button>`
    : '';

  const submitLabel = isCreate
    ? (ui.homeMode === 'local' ? t('home.create_local_btn') : (ui.busy ? t('home.creating') : t('home.create_btn')))
    : (ui.busy ? t('home.joining') : t('home.join_btn'));

  return `
    <div class="home-view">
      ${renderPrefSwitchers()}

      <header class="brand-header">
        ${renderBrandChipSvg()}
        <div>
          <h1 class="brand-title">${escapeHtml(t('brand.name'))}</h1>
          <p class="brand-tagline">${escapeHtml(t('app.tagline'))}</p>
        </div>
      </header>

      ${resumeHtml}

      <section class="card">
        <div class="tabs" role="tablist">
          <button type="button" role="tab" class="tab-btn ${isCreate ? 'active' : ''}" data-home-tab="create">
            ${escapeHtml(t('home.tab_create'))}
          </button>
          <button type="button" role="tab" class="tab-btn ${!isCreate ? 'active' : ''}" data-home-tab="join">
            ${escapeHtml(t('home.tab_join'))}
          </button>
        </div>

        <form id="home-form" class="home-form" novalidate>
          <div class="field">
            <label class="field-label" for="input-name">${escapeHtml(t('home.name_label'))}</label>
            <input
              id="input-name"
              class="input"
              type="text"
              maxlength="20"
              autocomplete="nickname"
              placeholder="${escapeHtml(t('home.name_placeholder'))}"
              value="${escapeHtml(ui.playerName)}"
            />
          </div>

          ${createModeHtml}
          ${errorHtml}
          ${reclaimBtnHtml}

          <button type="submit" class="btn btn-primary btn-block" id="btn-home-submit" ${ui.busy ? 'disabled' : ''}>
            ${escapeHtml(submitLabel)}
          </button>
        </form>
      </section>

      <details class="rules-disclosure" id="rules-disclosure" ${ui.rulesOpen ? 'open' : ''}>
        <summary>${escapeHtml(t('home.rules_summary'))}</summary>
        <ul class="rules-list">
          <li>${escapeHtml(t('home.rule_chips', { chips: tp('chips', STARTING_CHIPS), sb: SMALL_BLIND, bb: BIG_BLIND }))}</li>
          <li>${escapeHtml(t('home.rule_cards'))}</li>
          <li>${escapeHtml(t('home.rule_bust', { chips: STARTING_CHIPS, limit: ALCOHOL_PORTION_LIMIT }))}</li>
          <li>${escapeHtml(t('home.rule_sip', { limit: ALCOHOL_PORTION_LIMIT }))}</li>
          <li>${escapeHtml(t('home.rule_p2p'))}</li>
        </ul>
      </details>
    </div>
  `;
}

function bindHomeEvents() {
  bindPrefSwitcherEvents(appEl);

  const resumeBtn = document.getElementById('btn-resume-session');
  if (resumeBtn) resumeBtn.addEventListener('click', () => handleResumeSession());

  appEl.querySelectorAll('[data-home-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.homeTab = btn.getAttribute('data-home-tab');
      ui.homeError = null;
      ui.canReclaimName = false;
      render();
    });
  });

  appEl.querySelectorAll('[data-home-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.homeMode = btn.getAttribute('data-home-mode');
      ui.homeError = null;
      render();
    });
  });

  const nameInput = document.getElementById('input-name');
  if (nameInput) {
    nameInput.addEventListener('input', (e) => {
      ui.playerName = e.target.value;
    });
  }

  const codeInput = document.getElementById('input-code');
  if (codeInput) {
    codeInput.addEventListener('input', (e) => {
      ui.joinCode = e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4);
      e.target.value = ui.joinCode;
      ui.canReclaimName = false;
    });
  }

  const form = document.getElementById('home-form');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (ui.homeTab === 'create') handleCreateRoom();
      else handleJoinRoom(false);
    });
  }

  const reclaimBtn = document.getElementById('btn-reclaim-seat');
  if (reclaimBtn) {
    reclaimBtn.addEventListener('click', () => handleJoinRoom(true));
  }

  const rules = document.getElementById('rules-disclosure');
  if (rules) {
    rules.addEventListener('toggle', () => {
      ui.rulesOpen = rules.open;
    });
  }
}

function renderConnecting() {
  const subtitle = ui.connectingAction === 'create'
    ? t('conn.opening')
    : ui.connectingAction === 'resume'
      ? t('conn.resuming', { code: ui.connectingCode })
      : t('conn.joining', { code: ui.connectingCode });
  const statusLine = getConnLabel();

  return `
    <div class="connecting-view">
      <div class="spinner" aria-hidden="true"></div>
      <h2 class="modal-title">${escapeHtml(t('conn.title'))}</h2>
      <p class="modal-body-text">${escapeHtml(statusLine || subtitle)}</p>
      <button type="button" class="btn btn-secondary" id="btn-cancel-connect">
        ${escapeHtml(t('conn.cancel'))}
      </button>
    </div>
  `;
}

function bindConnectingEvents() {
  const btn = document.getElementById('btn-cancel-connect');
  if (btn) {
    btn.addEventListener('click', () => {
      ui.connectAttemptId++;
      ui.connecting = false;
      ui.busy = false;
      ui.homeError = null;
      teardownBackend();
    });
  }
}

// ==================== TOPBAR & LOCAL SWITCHER ====================

function renderTopbar() {
  const room = ui.room;
  const state = room.state;
  const host = isHost();
  const historyLen = ui.backendMode === 'p2p' && !host ? (room.historyCount || 0) : (room.history?.length || 0);
  const isOnline = ui.connStatus.state === 'connected';
  const dotClass = isOnline ? '' : (ui.connStatus.state === 'connecting' ? 'connecting' : 'reconnecting');
  const contextText = state.phase === 'lobby'
    ? t('topbar.lobby')
    : t('topbar.hand', { n: state.handNumber });

  const pillLabel = ui.backendMode === 'local'
    ? escapeHtml(t('topbar.local_badge', { code: room.code }))
    : `${escapeHtml(room.code)} ${ICONS.qr}`;
  const pillTitle = ui.backendMode === 'local'
    ? t('conn.local')
    : t('topbar.copy_code', { code: room.code });

  const reconnBtn = ui.backendMode === 'p2p' && !isOnline
    ? `<button type="button" class="reconn-badge" id="btn-topbar-reconnect">${escapeHtml(getConnLabel() || t('conn.reconnecting'))}</button>`
    : `<button type="button" class="reconn-badge hidden" id="btn-topbar-reconnect"></button>`;

  const undoBtn = host
    ? `<button type="button" class="icon-btn" id="btn-top-undo" title="${escapeHtml(t('topbar.undo'))}" aria-label="${escapeHtml(t('topbar.undo'))}" ${historyLen === 0 || ui.busy ? 'disabled' : ''}>${ICONS.undo}</button>`
    : '';

  return `
    <header class="topbar">
      <div class="topbar-left">
        <button type="button" class="room-pill" id="btn-room-pill" title="${escapeHtml(pillTitle)}">
          <span class="conn-dot ${dotClass}"></span>
          <span>${pillLabel}</span>
        </button>
        ${reconnBtn}
        <span class="topbar-context">${escapeHtml(contextText)}</span>
      </div>
      <div class="topbar-actions">
        ${undoBtn}
        <button type="button" class="icon-btn ${ui.soundEnabled ? 'is-active' : ''}" id="btn-top-sound" title="${escapeHtml(ui.soundEnabled ? t('topbar.sound_on') : t('topbar.sound_off'))}" aria-label="${escapeHtml(ui.soundEnabled ? t('topbar.sound_on') : t('topbar.sound_off'))}">
          ${ui.soundEnabled ? ICONS.soundOn : ICONS.soundOff}
        </button>
        <button type="button" class="icon-btn" id="btn-top-log" title="${escapeHtml(t('topbar.log'))}" aria-label="${escapeHtml(t('topbar.log'))}">${ICONS.log}</button>
        <button type="button" class="icon-btn" id="btn-top-settings" title="${escapeHtml(t('topbar.settings'))}" aria-label="${escapeHtml(t('topbar.settings'))}">${ICONS.settings}</button>
      </div>
    </header>
  `;
}

function renderLocalStrip() {
  if (ui.backendMode !== 'local' || !ui.room) return '';
  const uid = myUid();
  const chips = ui.room.state.players.map((p) => {
    const active = p.uid === uid ? 'active' : '';
    return `<button type="button" class="demo-player-chip ${active}" data-local-uid="${escapeHtml(p.uid)}">${escapeHtml(p.name)}</button>`;
  }).join('');

  return `
    <div class="demo-strip">
      <div class="demo-pills">${chips}</div>
      <label class="demo-auto-label">
        <input type="checkbox" id="chk-local-auto" ${ui.localAutoFollow ? 'checked' : ''} />
        <span>${escapeHtml(t('local.auto'))}</span>
      </label>
    </div>
  `;
}

function bindCommonTopbarEvents() {
  const pill = document.getElementById('btn-room-pill');
  if (pill) {
    pill.addEventListener('click', () => {
      if (ui.backendMode === 'local') {
        showToast(t('toast.local_no_qr'), 'info', 2500);
        return;
      }
      ui.activeModal = { type: 'qr' };
      renderModal();
    });
  }

  const reconn = document.getElementById('btn-topbar-reconnect');
  if (reconn) {
    reconn.addEventListener('click', () => handleReconnectNow());
  }

  const undoBtn = document.getElementById('btn-top-undo');
  if (undoBtn) {
    undoBtn.addEventListener('click', () => runLocked(() => dispatchCmd('undo', {}, ui.room.hostUid)));
  }

  const soundBtn = document.getElementById('btn-top-sound');
  if (soundBtn) {
    soundBtn.addEventListener('click', async () => {
      ui.soundEnabled = !ui.soundEnabled;
      safeSetPref(SOUND_KEY, ui.soundEnabled ? '1' : '0');
      if (ui.soundEnabled) {
        await unlockAudio();
        playDealCue();
      }
      render();
    });
  }

  const logBtn = document.getElementById('btn-top-log');
  if (logBtn) {
    logBtn.addEventListener('click', () => {
      ui.activeModal = { type: 'log' };
      renderModal();
    });
  }

  const settingsBtn = document.getElementById('btn-top-settings');
  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => {
      ui.activeModal = { type: 'settings' };
      renderModal();
    });
  }

  appEl.querySelectorAll('[data-local-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-local-uid');
      if (ui.localAutoFollow) {
        ui.localAutoFollow = false;
        showToast(t('local.auto_off_toast'), 'info', 1800);
      }
      ui.backend.setActiveUid(targetUid);
      ui.raiseOpen = false;
      clearArmTimers();
      render();
    });
  });

  const autoChk = document.getElementById('chk-local-auto');
  if (autoChk) {
    autoChk.addEventListener('change', (e) => {
      ui.localAutoFollow = Boolean(e.target.checked);
      if (ui.localAutoFollow && ui.room?.state?.turnUid) {
        ui.backend.setActiveUid(ui.room.state.turnUid);
      }
      render();
    });
  }
}

// ==================== LOBBY VIEW ====================

function renderLobby() {
  const room = ui.room;
  const players = room.state.players;
  const host = isHost();
  const uid = myUid();
  const isLocal = ui.backendMode === 'local';

  const inviteHtml = isLocal
    ? ''
    : `
      <section class="card invite-card">
        <div class="invite-code-big">${escapeHtml(room.code)}</div>
        <p class="invite-hint">${escapeHtml(t('lobby.code_hint'))}</p>
        <div class="invite-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-link">${ICONS.copy} ${escapeHtml(t('lobby.copy_link'))}</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-open-qr">${ICONS.qr} ${escapeHtml(t('lobby.show_qr'))}</button>
        </div>
      </section>
    `;

  const rowsHtml = players.map((p, idx) => {
    const canEdit = host || p.uid === uid;
    const isSelf = p.uid === uid;
    const isManual = p.uid.startsWith('manual_');
    const hostBadge = p.isHost ? `<span class="badge-sm badge-host">${escapeHtml(t('common.host'))}</span>` : '';
    const youBadge = isSelf && !isLocal ? `<span class="badge-sm badge-you">${escapeHtml(t('common.you'))}</span>` : '';
    const manualBadge = !isLocal && isManual ? `<span class="badge-sm badge-manual">${escapeHtml(t('common.no_phone'))}</span>` : '';

    const editBtn = canEdit
      ? `<button type="button" class="mini-btn" data-edit-uid="${escapeHtml(p.uid)}" title="${escapeHtml(t('lobby.edit_name'))}" aria-label="${escapeHtml(t('lobby.edit_name'))}">${ICONS.edit}</button>`
      : '';

    const upBtn = host
      ? (idx > 0
          ? `<button type="button" class="mini-btn" data-move-uid="${escapeHtml(p.uid)}" data-move-dir="-1" title="${escapeHtml(t('lobby.move_up'))}" aria-label="${escapeHtml(t('lobby.move_up'))}">${ICONS.up}</button>`
          : `<span class="mini-btn-spacer"></span>`)
      : '';

    const downBtn = host
      ? (idx < players.length - 1
          ? `<button type="button" class="mini-btn" data-move-uid="${escapeHtml(p.uid)}" data-move-dir="1" title="${escapeHtml(t('lobby.move_down'))}" aria-label="${escapeHtml(t('lobby.move_down'))}">${ICONS.down}</button>`
          : `<span class="mini-btn-spacer"></span>`)
      : '';

    const canKick = host && p.uid !== room.hostUid && players.length > 1;
    const kickBtn = canKick
      ? `<button type="button" class="mini-btn mini-btn-danger" data-kick-uid="${escapeHtml(p.uid)}" data-kick-name="${escapeHtml(p.name)}" title="${escapeHtml(t('lobby.remove_player'))}" aria-label="${escapeHtml(t('lobby.remove_player'))}">${ICONS.close}</button>`
      : '';

    return `
      <div class="roster-row">
        <div class="roster-main">
          <span class="roster-idx">${idx + 1}</span>
          <span class="roster-name">${escapeHtml(p.name)}</span>
          ${hostBadge}${youBadge}${manualBadge}
        </div>
        <div class="roster-controls">
          ${editBtn}${upBtn}${downBtn}${kickBtn}
        </div>
      </div>
    `;
  }).join('');

  const addPlayerHtml = isLocal && players.length < 10
    ? `
      <form id="form-local-add" class="inline-add-row">
        <input id="input-local-player" class="input-sm" type="text" maxlength="20" placeholder="${escapeHtml(t('lobby.add_local_placeholder'))}" value="${escapeHtml(ui.localAddName)}" />
        <button type="submit" class="btn btn-secondary btn-sm" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('lobby.add_btn'))}</button>
      </form>
    `
    : (host && !isLocal && players.length < 10
        ? `
          <details class="add-manual-disclosure" id="manual-add-details" ${ui.manualAddOpen ? 'open' : ''}>
            <summary>${escapeHtml(t('lobby.add_manual_summary'))}</summary>
            <form id="form-manual-add" class="inline-add-row">
              <input id="input-manual-player" class="input-sm" type="text" maxlength="20" placeholder="${escapeHtml(t('lobby.add_manual_placeholder'))}" value="${escapeHtml(ui.manualAddName)}" />
              <button type="submit" class="btn btn-secondary btn-sm" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('lobby.add_btn'))}</button>
            </form>
          </details>
        `
        : '');

  const footerHtml = host
    ? `<button type="button" class="btn btn-primary btn-block" id="btn-start-hand" ${players.length < 2 || ui.busy ? 'disabled' : ''}>
        ${escapeHtml(players.length < 2 ? t('lobby.need_two') : t('lobby.start_btn'))}
      </button>`
    : `<div class="status-strip">${escapeHtml(t('lobby.wait_host'))}</div>`;

  return `
    ${renderTopbar()}
    ${renderLocalStrip()}
    <div class="lobby-view">
      ${inviteHtml}
      <section class="card">
        <div class="section-head">
          <h2 class="section-title">${escapeHtml(t('lobby.players_title', { count: players.length }))}</h2>
        </div>
        ${host ? `<p class="section-hint">${escapeHtml(t('lobby.dealer_hint'))}</p>` : ''}
        <div class="roster-list">${rowsHtml}</div>
        ${addPlayerHtml}
      </section>
      ${footerHtml}
    </div>
  `;
}

function bindLobbyEvents() {
  const copyBtn = document.getElementById('btn-copy-link');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => {
      const url = new URL(window.location.href);
      url.searchParams.set('room', ui.room.code);
      copyText(url.toString(), t('lobby.link_copied'));
    });
  }

  const qrBtn = document.getElementById('btn-open-qr');
  if (qrBtn) {
    qrBtn.addEventListener('click', () => {
      ui.activeModal = { type: 'qr' };
      renderModal();
    });
  }

  appEl.querySelectorAll('[data-edit-uid]').forEach((btn) => {
    btn.addEventListener('click', () => openRenameModal(btn.getAttribute('data-edit-uid')));
  });

  appEl.querySelectorAll('[data-move-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-move-uid');
      const direction = Number(btn.getAttribute('data-move-dir'));
      runLocked(() => dispatchCmd('move_seat', { targetUid, direction }, ui.room.hostUid));
    });
  });

  appEl.querySelectorAll('[data-kick-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-kick-uid');
      const targetName = btn.getAttribute('data-kick-name');
      ui.activeModal = { type: 'confirm', action: 'kick', targetUid, targetName };
      renderModal();
    });
  });

  const localInput = document.getElementById('input-local-player');
  if (localInput) {
    localInput.addEventListener('input', (e) => {
      ui.localAddName = e.target.value;
    });
  }

  const localForm = document.getElementById('form-local-add');
  if (localForm) {
    localForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      let name = ui.localAddName.trim();
      if (!name) {
        const used = new Set(ui.room.state.players.map((p) => p.name.toLowerCase()));
        name = getSampleNames().find((n) => !used.has(n.toLowerCase())) || '';
      }
      if (!name) return;
      const ok = await runLocked(() => dispatchCmd('host_add_player', { name }, ui.room.hostUid));
      if (ok) {
        ui.localAddName = '';
        render();
      }
    });
  }

  const manualDetails = document.getElementById('manual-add-details');
  if (manualDetails) {
    manualDetails.addEventListener('toggle', () => {
      ui.manualAddOpen = manualDetails.open;
    });
  }

  const manualInput = document.getElementById('input-manual-player');
  if (manualInput) {
    manualInput.addEventListener('input', (e) => {
      ui.manualAddName = e.target.value;
    });
  }

  const manualForm = document.getElementById('form-manual-add');
  if (manualForm) {
    manualForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = ui.manualAddName.trim();
      if (!name) return;
      const ok = await runLocked(() => dispatchCmd('host_add_player', { name }, ui.room.hostUid));
      if (ok) {
        ui.manualAddName = '';
        render();
      }
    });
  }

  const startBtn = document.getElementById('btn-start-hand');
  if (startBtn) {
    startBtn.addEventListener('click', () => {
      runLocked(() => dispatchCmd('start_hand', {}, ui.room.hostUid));
    });
  }
}

// ==================== TABLE VIEW & BOARD CARDS ====================

function renderStreetRail(state) {
  const activeStreet = state.phase === 'showdown' ? 'showdown' : state.street;
  const activeIdx = activeStreet === 'showdown' ? STREETS.length : STREETS.indexOf(activeStreet);
  const steps = STREETS.map((st, idx) => {
    const cls = idx < activeIdx ? 'done' : (idx === activeIdx ? 'active' : '');
    return `<span class="street-step ${cls}">${escapeHtml(t(`street.${st}`))}</span>`;
  });
  if (state.phase === 'showdown') {
    steps.push(`<span class="street-step active">${escapeHtml(t('street.showdown'))}</span>`);
  }
  return `<div class="street-rail">${steps.join('')}</div>`;
}

function renderBoardCardsStrip(state) {
  const revealed = Number(state.boardCardsRevealed) || 0;
  const isDeal = state.phase === 'deal';

  const slotClass = (cardNum) => {
    if (cardNum <= revealed) return 'open';
    if (isDeal) {
      if (state.street === 'flop' && cardNum <= 3) return 'opening';
      if (state.street === 'turn' && cardNum === 4) return 'opening';
      if (state.street === 'river' && cardNum === 5) return 'opening';
    }
    return '';
  };

  const card = (num) => {
    const cls = slotClass(num);
    const label = cls === 'open' ? '✓' : (cls === 'opening' ? '↑' : num);
    return `<div class="board-card ${cls}">${label}</div>`;
  };

  return `
    <div class="board-cards-strip" aria-label="${escapeHtml(t('deal.cards_label', { revealed }))}">
      <div class="board-group">${card(1)}${card(2)}${card(3)}</div>
      <div class="board-group">${card(4)}</div>
      <div class="board-group">${card(5)}</div>
    </div>
  `;
}

function renderDealCuePill(state) {
  const dealerName = state.dealerIndex >= 0 ? state.players[state.dealerIndex]?.name : '';
  let cls = '';
  let text = '';

  if (state.phase === 'deal') {
    cls = state.isAllInRunout ? 'is-allin' : 'is-deal';
    if (state.isAllInRunout) {
      text = state.street === 'flop'
        ? t('deal.allin_flop')
        : state.street === 'turn'
          ? t('deal.allin_turn')
          : t('deal.allin_river');
    } else {
      text = state.street === 'flop'
        ? t('deal.flop_cue')
        : state.street === 'turn'
          ? t('deal.turn_cue')
          : t('deal.river_cue');
    }
  } else if (state.phase === 'showdown') {
    cls = 'is-showdown';
    text = t('deal.showdown_cue');
  } else if (state.phase === 'hand_over') {
    text = t('deal.hand_over_cue');
  } else if (state.street === 'preflop') {
    text = dealerName ? t('deal.preflop_cue', { dealer: dealerName }) : t('deal.preflop_cue_short');
  } else {
    text = t('deal.cards_label', { revealed: state.boardCardsRevealed || 0 });
  }

  return `<div class="deal-cue-pill ${cls}">${ICONS.cards} <span>${escapeHtml(text)}</span></div>`;
}

function renderTable() {
  const room = ui.room;
  const state = room.state;
  const uid = myUid();
  const dealerUid = state.dealerIndex >= 0 ? state.players[state.dealerIndex]?.uid : null;

  const sidePotChips = state.phase === 'showdown' && state.pots.length > 1
    ? `<div class="side-pot-chips">${state.pots.map((pot, i) => `<span class="side-pot-chip">${escapeHtml(formatPotLabel(pot))} · ${pot.amount}</span>`).join('')}</div>`
    : '';

  const myPen = uid && state.pendingPenalties ? state.pendingPenalties[uid] : null;
  const penaltyBannerHtml = myPen
    ? `
      <div class="penalty-banner">
        <span class="penalty-banner-title">${escapeHtml(
          myPen.type === 'portion'
            ? t('penalty.banner_portion', { chips: myPen.rebuyAmount || STARTING_CHIPS })
            : t('penalty.banner_sip')
        )}</span>
        <button type="button" class="btn btn-warn-soft btn-sm" id="btn-open-my-penalty">${escapeHtml(t('penalty.banner_btn'))}</button>
      </div>
    `
    : '';

  const seatRowsHtml = state.players.map((p) => {
    const isSelf = p.uid === uid;
    const isTurn = state.phase === 'betting' && state.turnUid === p.uid;
    const isDealer = p.uid === dealerUid;
    const isSB = p.uid === state.sbUid;
    const isBB = p.uid === state.bbUid;
    const isManual = p.uid.startsWith('manual_');

    const posBadges = [];
    if (isDealer) posBadges.push(`<span class="pos-badge dealer">D</span>`);
    if (isSB) posBadges.push(`<span class="pos-badge">SB</span>`);
    if (isBB) posBadges.push(`<span class="pos-badge">BB</span>`);

    const tags = [];
    if (isSelf && ui.backendMode !== 'local') tags.push(`<span class="badge-sm badge-you">${escapeHtml(t('common.you'))}</span>`);
    if (isManual && ui.backendMode !== 'local') tags.push(`<span class="badge-sm badge-manual">${escapeHtml(t('common.no_phone'))}</span>`);
    if (!p.inHand) tags.push(`<span class="badge-sm badge-fold">${escapeHtml(t('table.status_out'))}</span>`);
    else if (p.folded) tags.push(`<span class="badge-sm badge-fold">${escapeHtml(t('table.status_folded'))}</span>`);
    else if (p.allIn) tags.push(`<span class="badge-sm badge-allin">${escapeHtml(t('table.status_allin'))}</span>`);
    else if (state.phase === 'betting' && p.actedThisRound && p.roundBet === 0 && state.currentBet === 0) {
      tags.push(`<span class="badge-sm badge-check">${escapeHtml(t('table.status_check'))}</span>`);
    }
    if (p.chips === 0 && !p.inHand) tags.push(`<span class="badge-sm badge-warn">${escapeHtml(t('table.status_bust'))}</span>`);

    const rowCls = [
      'seat-row',
      isSelf ? 'is-self' : '',
      isTurn ? 'is-turn' : '',
      p.folded || !p.inHand ? 'is-folded' : ''
    ].filter(Boolean).join(' ');

    return `
      <div class="${rowCls}">
        <div class="seat-info">
          <div class="seat-name-line">
            ${posBadges.join('')}
            <span class="seat-name">${escapeHtml(p.name)}</span>
          </div>
          ${tags.length ? `<div class="seat-tags">${tags.join('')}</div>` : ''}
        </div>
        <div class="seat-bet ${p.roundBet > 0 ? 'has-bet' : ''}">${p.roundBet > 0 ? p.roundBet : '—'}</div>
        <div class="seat-stack ${p.chips === 0 ? 'is-zero' : ''}">${p.chips}</div>
      </div>
    `;
  }).join('');

  return `
    ${renderTopbar()}
    ${renderLocalStrip()}
    <div class="table-view">
      <section class="table-stage">
        ${renderStreetRail(state)}
        ${renderBoardCardsStrip(state)}
        ${renderDealCuePill(state)}
        <div class="pot-readout">
          <span class="pot-label">${escapeHtml(t('table.pot'))}</span>
          <span class="pot-value">${state.potTotal}</span>
        </div>
        ${sidePotChips}
      </section>

      ${penaltyBannerHtml}

      <section class="seats-ledger">
        <div class="ledger-head">
          <span>${escapeHtml(t('common.player'))}</span>
          <span class="num">${escapeHtml(t('table.bet_col'))}</span>
          <span class="num">${escapeHtml(t('table.stack_col'))}</span>
        </div>
        ${seatRowsHtml}
      </section>
    </div>

    <div class="action-dock">${renderActionDock(state)}</div>
  `;
}

function computeRaisePresets(actor, opts) {
  const min = opts.minRaiseTo;
  const max = opts.maxRaiseTo;
  const raw = [
    min,
    Math.min(max, Math.max(min, min + BIG_BLIND)),
    Math.min(max, Math.max(min, Math.round((min + max) / 2))),
    max
  ];
  const unique = [];
  for (const val of raw) {
    if (!unique.includes(val)) unique.push(val);
  }
  return unique.map((val) => {
    const label = val === max
      ? t('act.raise_allin', { n: val })
      : (val === min ? t('act.raise_min', { n: val }) : String(val));
    return { val, label };
  });
}

function renderActionDock(state) {
  const uid = myUid();
  const host = isHost();

  // 1. DEAL GATE (Confirm physical cards opened!)
  if (state.phase === 'deal') {
    if (!host) {
      return `<div class="waiting-bar"><span>${escapeHtml(t('deal.wait_host'))}</span></div>`;
    }
    const mainLabel = state.street === 'flop'
      ? t('deal.btn_flop')
      : state.street === 'turn'
        ? t('deal.btn_turn')
        : t('deal.btn_river');

    const skipBtn = state.isAllInRunout && state.street !== 'river'
      ? `<button type="button" class="btn btn-secondary btn-block" id="btn-confirm-deal-all" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('deal.btn_all_showdown'))}</button>`
      : '';

    return `
      <div class="deal-dock-bar">
        <button type="button" class="btn btn-primary btn-block" id="btn-confirm-deal" ${ui.busy ? 'disabled' : ''}>
          ${ICONS.cards} ${escapeHtml(mainLabel)}
        </button>
        ${skipBtn}
      </div>
    `;
  }

  // 2. SHOWDOWN
  if (state.phase === 'showdown') {
    if (!host) {
      const potInfo = state.pots.map((pot) => {
        const names = pot.eligibleUids.map((id) => state.players.find((p) => p.uid === id)?.name || '?').join(', ');
        return `<div class="showdown-pot-card">
          <div class="showdown-pot-head"><span>${escapeHtml(formatPotLabel(pot))}</span><span class="mono">${pot.amount}</span></div>
          <div class="showdown-eligible-line">${escapeHtml(t('showdown.eligible'))} ${escapeHtml(names)}</div>
        </div>`;
      }).join('');
      return `
        <div class="status-strip">${escapeHtml(t('showdown.wait_host'))}</div>
        <div class="showdown-panel">${potInfo}</div>
      `;
    }

    const potsHtml = state.pots.map((pot) => {
      const selected = ui.potWinners[pot.id] || [];
      const pills = pot.eligibleUids.map((pUid) => {
        const p = state.players.find((pl) => pl.uid === pUid);
        const isSel = selected.includes(pUid);
        return `<button type="button" class="winner-pill ${isSel ? 'selected' : ''}" data-pot-id="${escapeHtml(pot.id)}" data-winner-uid="${escapeHtml(pUid)}">${escapeHtml(p?.name || '?')}</button>`;
      }).join('');
      return `
        <div class="showdown-pot-card">
          <div class="showdown-pot-head">
            <span>${escapeHtml(formatPotLabel(pot))}</span>
            <span class="mono">${pot.amount}</span>
          </div>
          <div class="winner-pills">${pills}</div>
        </div>
      `;
    }).join('');

    const allSelected = state.pots.every((pot) => (ui.potWinners[pot.id] || []).length > 0);
    let confirmLabel = t('showdown.confirm_multi', { count: state.pots.length });
    if (state.pots.length === 1 && allSelected) {
      const pot = state.pots[0];
      const names = (ui.potWinners[pot.id] || [])
        .map((id) => state.players.find((p) => p.uid === id)?.name || '?')
        .join(', ');
      confirmLabel = t('showdown.confirm_single', { amount: pot.amount, names });
    }

    return `
      <div class="showdown-head">
        <div class="dock-self-bar">
          <span>${escapeHtml(t('showdown.title'))}</span>
          <span class="muted">${escapeHtml(t('showdown.split_hint'))}</span>
        </div>
      </div>
      <div class="showdown-panel">${potsHtml}</div>
      <button type="button" class="btn btn-emerald btn-block" id="btn-confirm-showdown" ${!allSelected || ui.busy ? 'disabled' : ''}>
        ${escapeHtml(confirmLabel)}
      </button>
    `;
  }

  // 3. HAND OVER
  if (state.phase === 'hand_over') {
    const res = state.lastHandResult;
    let resultHtml = '';
    if (res && Array.isArray(res.awards) && res.awards.length > 0) {
      const awardsLines = res.awards.map((a) => {
        const label = formatPotLabel(a);
        const detail = a.payouts
          ? a.winnerUids.map((id, i) => `${a.winnerNames[i] || '?'} +${a.payouts[id] ?? ''}`).join(', ')
          : `${(a.winnerNames || []).join(', ')} (+${a.amount})`;
        return `<div class="result-award">${escapeHtml(label)}: ${escapeHtml(detail)}</div>`;
      }).join('');
      const uncalledLine = Array.isArray(res.uncalledReturns) && res.uncalledReturns.length > 0
        ? `<div class="result-sub">${escapeHtml(t('showdown.uncalled', {
            items: res.uncalledReturns.map((r) => `${r.name || state.players.find((p) => p.uid === r.uid)?.name || '?'} +${r.amount}`).join(', ')
          }))}</div>`
        : '';
      resultHtml = `
        <div class="result-strip">
          <div class="result-title">${escapeHtml(t('showdown.result_title', { n: res.handNumber }))}</div>
          ${awardsLines}
          ${uncalledLine}
        </div>
      `;
    }

    const blocking = Object.values(state.pendingPenalties || {}).filter((pen) => pen && pen.rebuyAmount > 0);
    const blockingNames = blocking.map((pen) => state.players.find((p) => p.uid === pen.uid)?.name || '?').join(', ');
    const blockingHtml = blocking.length > 0
      ? `<div class="blocking-rebuys">${escapeHtml(t('showdown.blocking', { chips: STARTING_CHIPS, names: blockingNames }))}</div>`
      : '';

    if (host) {
      return `
        ${resultHtml}
        ${blockingHtml}
        <button type="button" class="btn btn-primary btn-block" id="btn-next-hand" ${blocking.length > 0 || ui.busy ? 'disabled' : ''}>
          ${escapeHtml(t('showdown.next_hand'))}
        </button>
      `;
    }

    return `
      ${resultHtml}
      ${blockingHtml}
      <div class="waiting-bar">
        <span>${escapeHtml(t('showdown.wait_next'))}</span>
      </div>
    `;
  }

  // 4. BETTING PHASE
  const turnUid = state.turnUid;
  const actorUid = ui.backendMode === 'local' ? turnUid : (turnUid === uid ? uid : (host && ui.hostProxyOpen ? turnUid : null));
  const actor = state.players.find((p) => p.uid === turnUid);

  if (!actorUid || !actor) {
    const proxyBtn = host && ui.backendMode !== 'local'
      ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-toggle-proxy">${escapeHtml(t('table.proxy_toggle'))}</button>`
      : '';
    return `
      <div class="waiting-bar">
        <span>${escapeHtml(t('table.waiting_for', { name: actor?.name || '…' }))}</span>
        ${proxyBtn}
      </div>
    `;
  }

  const actingAsProxy = ui.backendMode !== 'local' && actorUid !== uid;
  const opts = getAvailableActions(state, actorUid);
  const toCall = Math.max(0, state.currentBet - actor.roundBet);

  const proxyBanner = actingAsProxy
    ? `<div class="proxy-banner">
        <span>${escapeHtml(t('table.proxy_active', { name: actor.name }))}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-proxy">${escapeHtml(t('table.proxy_close'))}</button>
      </div>`
    : '';

  const selfBar = `
    <div class="dock-self-bar">
      <span>${escapeHtml(actingAsProxy ? t('table.actor_stack', { name: actor.name }) : t('table.your_stack'))}: <strong>${actor.chips}</strong></span>
      <span>${escapeHtml(t('table.to_call'))}: <strong>${toCall}</strong></span>
    </div>
  `;

  // Raise Drawer (only render drawer when open so primary row doesn't duplicate beneath it)
  if (ui.raiseOpen && opts.canRaise) {
    if (ui.raiseValue < opts.minRaiseTo || ui.raiseValue > opts.maxRaiseTo) {
      ui.raiseValue = opts.minRaiseTo;
    }
    const presets = computeRaisePresets(actor, opts);
    const presetBtns = presets.map((pr) => {
      const cls = pr.val === ui.raiseValue ? 'active' : '';
      return `<button type="button" class="preset-btn ${cls}" data-preset-val="${pr.val}">${escapeHtml(pr.label)}</button>`;
    }).join('');
    const confirmRaiseText = ui.raiseValue >= opts.maxRaiseTo
      ? t('act.raise_allin_confirm', { n: ui.raiseValue })
      : t('act.raise_confirm', { n: ui.raiseValue });

    return `
      ${proxyBanner}
      <div class="raise-drawer">
        <div class="raise-head">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-raise-cancel">${escapeHtml(t('act.close_raise'))}</button>
          <span class="field-label">${escapeHtml(t('act.raise_title'))}</span>
          <span class="raise-amount-readout" id="raise-readout">${ui.raiseValue}</span>
        </div>
        <div class="raise-slider-row">
          <button type="button" class="mini-btn" id="btn-raise-minus" ${ui.raiseValue <= opts.minRaiseTo ? 'disabled' : ''}>−</button>
          <input id="input-raise-range" class="raise-range" type="range" min="${opts.minRaiseTo}" max="${opts.maxRaiseTo}" step="1" value="${ui.raiseValue}" />
          <button type="button" class="mini-btn" id="btn-raise-plus" ${ui.raiseValue >= opts.maxRaiseTo ? 'disabled' : ''}>+</button>
        </div>
        <div class="raise-presets">${presetBtns}</div>
        <button type="button" class="btn btn-primary btn-block" id="btn-raise-confirm" ${ui.busy ? 'disabled' : ''}>
          ${escapeHtml(confirmRaiseText)}
        </button>
      </div>
    `;
  }

  // Primary betting row
  const foldLabel = ui.foldArmed ? t('act.fold_confirm') : t('act.fold');
  const foldCls = ui.foldArmed ? 'btn btn-armed' : 'btn btn-danger-soft';

  let midBtn = '';
  if (opts.canCheck) {
    midBtn = `<button type="button" class="btn btn-emerald" id="btn-act-check" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('act.check'))}</button>`;
  } else if (opts.canCall) {
    if (opts.isCallAllIn) {
      const lbl = ui.callAllInArmed ? t('act.call_allin_confirm', { n: opts.callAmount }) : t('act.call_allin', { n: opts.callAmount });
      midBtn = `<button type="button" class="btn ${ui.callAllInArmed ? 'btn-armed' : 'btn-emerald'}" id="btn-act-call" ${ui.busy ? 'disabled' : ''}>${escapeHtml(lbl)}</button>`;
    } else {
      midBtn = `<button type="button" class="btn btn-emerald" id="btn-act-call" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('act.call', { n: opts.callAmount }))}</button>`;
    }
  }

  // Hide separate Raise button if minRaiseTo === maxRaiseTo (use All-in directly!)
  const showRaise = opts.canRaise && opts.minRaiseTo < opts.maxRaiseTo;
  const raiseBtn = showRaise
    ? `<button type="button" class="btn btn-primary" id="btn-act-raise" ${ui.busy ? 'disabled' : ''}>${escapeHtml(state.currentBet === 0 ? t('act.bet') : t('act.raise'))}</button>`
    : '';

  const showAllIn = opts.canAllIn && !opts.isCallAllIn;
  const allInBtn = showAllIn
    ? `<button type="button" class="btn ${ui.allInArmed ? 'btn-armed' : 'btn-secondary'}" id="btn-act-allin" ${ui.busy ? 'disabled' : ''}>
        ${escapeHtml(ui.allInArmed ? t('act.allin_confirm', { n: opts.allInTotalBet }) : t('act.allin', { n: opts.allInTotalBet }))}
      </button>`
    : '';

  const actionCount = 1 + (midBtn ? 1 : 0) + (raiseBtn ? 1 : 0);
  const gridCls = actionCount >= 3 ? 'dock-row-3' : 'dock-row-2';

  return `
    ${proxyBanner}
    ${selfBar}
    <div class="${gridCls}">
      <button type="button" class="${foldCls}" id="btn-act-fold" ${ui.busy ? 'disabled' : ''}>${escapeHtml(foldLabel)}</button>
      ${midBtn}
      ${raiseBtn}
    </div>
    ${allInBtn}
  `;
}

function sendBetAction(action, raiseTo = null) {
  if (isDockGuarded()) return;
  const state = ui.room.state;
  const actingAsProxy = ui.backendMode !== 'local' && state.turnUid !== myUid() && isHost();
  clearArmTimers();
  ui.raiseOpen = false;
  if (actingAsProxy) {
    runLocked(() => dispatchCmd('host_act_for_turn', { action, raiseTo, expectedTurnUid: state.turnUid }));
  } else {
    runLocked(() => dispatchCmd('bet', { action, raiseTo }, state.turnUid));
  }
}

function bindTableEvents() {
  const penBtn = document.getElementById('btn-open-my-penalty');
  if (penBtn) {
    penBtn.addEventListener('click', () => {
      ui.activeModal = { type: 'penalty', targetUid: myUid() };
      renderModal();
    });
  }

  const dealBtn = document.getElementById('btn-confirm-deal');
  if (dealBtn) {
    dealBtn.addEventListener('click', () => {
      if (isDockGuarded()) return;
      runLocked(() => dispatchCmd('confirm_deal', { skipToShowdown: false }, ui.room.hostUid));
    });
  }

  const dealAllBtn = document.getElementById('btn-confirm-deal-all');
  if (dealAllBtn) {
    dealAllBtn.addEventListener('click', () => {
      if (isDockGuarded()) return;
      runLocked(() => dispatchCmd('confirm_deal', { skipToShowdown: true }, ui.room.hostUid));
    });
  }

  const proxyBtn = document.getElementById('btn-toggle-proxy');
  if (proxyBtn) {
    proxyBtn.addEventListener('click', () => {
      ui.hostProxyOpen = !ui.hostProxyOpen;
      ui.raiseOpen = false;
      clearArmTimers();
      render();
    });
  }

  const state = ui.room.state;
  const actorUid = state.turnUid;
  const opts = state.phase === 'betting' && actorUid ? getAvailableActions(state, actorUid) : null;

  const foldBtn = document.getElementById('btn-act-fold');
  if (foldBtn && opts) {
    foldBtn.addEventListener('click', () => {
      if (isDockGuarded()) return;
      if (opts.canCheck && !ui.foldArmed) {
        armButton('foldArmed');
        return;
      }
      sendBetAction('fold');
    });
  }

  const checkBtn = document.getElementById('btn-act-check');
  if (checkBtn) {
    checkBtn.addEventListener('click', () => sendBetAction('check'));
  }

  const callBtn = document.getElementById('btn-act-call');
  if (callBtn && opts) {
    callBtn.addEventListener('click', () => {
      if (isDockGuarded()) return;
      if (opts.isCallAllIn && !ui.callAllInArmed) {
        armButton('callAllInArmed');
        return;
      }
      sendBetAction('call');
    });
  }

  const raiseBtn = document.getElementById('btn-act-raise');
  if (raiseBtn && opts) {
    raiseBtn.addEventListener('click', () => {
      clearArmTimers();
      ui.raiseOpen = true;
      ui.raiseValue = opts.minRaiseTo;
      render();
    });
  }

  const allInBtn = document.getElementById('btn-act-allin');
  if (allInBtn) {
    allInBtn.addEventListener('click', () => {
      if (isDockGuarded()) return;
      if (!ui.allInArmed) {
        armButton('allInArmed');
        return;
      }
      sendBetAction('all_in');
    });
  }

  const raiseCancel = document.getElementById('btn-raise-cancel');
  if (raiseCancel) {
    raiseCancel.addEventListener('click', () => {
      ui.raiseOpen = false;
      render();
    });
  }

  const raiseRange = document.getElementById('input-raise-range');
  const raiseReadout = document.getElementById('raise-readout');
  const raiseConfirm = document.getElementById('btn-raise-confirm');
  const updateRaiseUi = (val) => {
    ui.raiseValue = val;
    if (raiseRange) raiseRange.value = String(val);
    if (raiseReadout) raiseReadout.textContent = String(val);
    if (raiseConfirm && opts) {
      raiseConfirm.textContent = val >= opts.maxRaiseTo
        ? t('act.raise_allin_confirm', { n: val })
        : t('act.raise_confirm', { n: val });
    }
    appEl.querySelectorAll('[data-preset-val]').forEach((el) => {
      el.classList.toggle('active', Number(el.getAttribute('data-preset-val')) === val);
    });
    const mBtn = document.getElementById('btn-raise-minus');
    const pBtn = document.getElementById('btn-raise-plus');
    if (mBtn && opts) mBtn.disabled = val <= opts.minRaiseTo;
    if (pBtn && opts) pBtn.disabled = val >= opts.maxRaiseTo;
  };

  if (raiseRange && opts) {
    raiseRange.addEventListener('input', (e) => {
      updateRaiseUi(Number(e.target.value));
    });
  }

  const minusBtn = document.getElementById('btn-raise-minus');
  if (minusBtn && opts) {
    minusBtn.addEventListener('click', () => updateRaiseUi(Math.max(opts.minRaiseTo, ui.raiseValue - 1)));
  }

  const plusBtn = document.getElementById('btn-raise-plus');
  if (plusBtn && opts) {
    plusBtn.addEventListener('click', () => updateRaiseUi(Math.min(opts.maxRaiseTo, ui.raiseValue + 1)));
  }

  appEl.querySelectorAll('[data-preset-val]').forEach((btn) => {
    btn.addEventListener('click', () => updateRaiseUi(Number(btn.getAttribute('data-preset-val'))));
  });

  if (raiseConfirm && opts) {
    raiseConfirm.addEventListener('click', () => {
      if (ui.raiseValue >= opts.maxRaiseTo) {
        sendBetAction('all_in');
      } else {
        sendBetAction('raise', ui.raiseValue);
      }
    });
  }

  // Showdown winner pills (with smart cross-pot consistency auto-sync!)
  appEl.querySelectorAll('[data-pot-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const potId = btn.getAttribute('data-pot-id');
      const winnerUid = btn.getAttribute('data-winner-uid');
      const cur = Array.isArray(ui.potWinners[potId]) ? ui.potWinners[potId].slice() : [];
      const idx = cur.indexOf(winnerUid);
      if (idx === -1) cur.push(winnerUid);
      else cur.splice(idx, 1);
      ui.potWinners[potId] = cur;

      // Auto-sync later side pots when main/earlier pot winners are eligible for them
      const pots = ui.room.state.pots;
      const potIdx = pots.findIndex((p) => p.id === potId);
      if (potIdx >= 0) {
        for (let j = potIdx + 1; j < pots.length; j++) {
          const pj = pots[j];
          const overlap = cur.filter((id) => pj.eligibleUids.includes(id));
          if (cur.length === 0 || overlap.length > 0) {
            ui.potWinners[pj.id] = overlap;
          }
        }
      }
      render();
    });
  });

  const confirmShowdown = document.getElementById('btn-confirm-showdown');
  if (confirmShowdown) {
    confirmShowdown.addEventListener('click', () => {
      if (isDockGuarded()) return;
      runLocked(() => dispatchCmd('resolve_showdown', { winnersByPotId: ui.potWinners }, ui.room.hostUid));
    });
  }

  const nextHandBtn = document.getElementById('btn-next-hand');
  if (nextHandBtn) {
    nextHandBtn.addEventListener('click', () => {
      if (isDockGuarded()) return;
      runLocked(() => dispatchCmd('start_hand', {}, ui.room.hostUid));
    });
  }
}

// ==================== MODALS ====================

function openRenameModal(targetUid) {
  const player = ui.room?.state?.players?.find((p) => p.uid === targetUid);
  if (!player) return;
  ui.renameDraft = player.name;
  ui.renameError = null;
  ui.activeModal = { type: 'rename', targetUid };
  renderModal();
}

function getModalKey(modal) {
  if (!modal) return '';
  if (modal.type === 'rename') return `rename:${modal.targetUid}`;
  if (modal.type === 'confirm') return `confirm:${modal.action}:${modal.targetUid || ''}`;
  if (modal.type === 'penalty') return `penalty:${modal.targetUid}`;
  return modal.type;
}

function renderModal() {
  const modal = ui.activeModal;
  if (!modal || !ui.room) {
    modalRoot.classList.add('hidden');
    modalRoot.setAttribute('aria-hidden', 'true');
    modalRoot.innerHTML = '';
    ui.renderedModalKey = null;
    document.body.classList.remove('modal-open');
    return;
  }

  document.body.classList.add('modal-open');
  modalRoot.classList.remove('hidden');
  modalRoot.setAttribute('aria-hidden', 'false');

  const key = getModalKey(modal);
  const existingSheet = modalRoot.querySelector('.modal-sheet');
  const prevScrollTop = existingSheet && ui.renderedModalKey === key ? existingSheet.scrollTop : 0;

  // Preserve rename input focus while typing across background P2P updates
  if (ui.renderedModalKey === key && modal.type === 'rename' && existingSheet) {
    const form = existingSheet.querySelector('#form-rename');
    if (form) {
      let errEl = form.querySelector('.form-error');
      const submitBtn = form.querySelector('button[type="submit"]');
      if (ui.renameError) {
        if (!errEl) {
          errEl = document.createElement('div');
          errEl.className = 'form-error';
          errEl.setAttribute('role', 'alert');
          form.insertBefore(errEl, submitBtn || null);
        }
        errEl.textContent = ui.renameError;
      } else if (errEl) {
        errEl.remove();
      }
      if (submitBtn) submitBtn.disabled = Boolean(ui.busy);
      return;
    }
  }

  const bodyHtml = buildModalContent(modal);
  if (!bodyHtml) {
    ui.activeModal = null;
    renderModal();
    return;
  }

  if (existingSheet && ui.renderedModalKey === key) {
    existingSheet.innerHTML = `<div class="sheet-handle"></div>${bodyHtml}`;
    existingSheet.scrollTop = prevScrollTop;
  } else {
    modalRoot.innerHTML = `<div class="modal-backdrop" id="modal-backdrop"><div class="modal-sheet">${`<div class="sheet-handle"></div>${bodyHtml}`}</div></div>`;
  }
  ui.renderedModalKey = key;
  bindModalEvents(modal);
}

function buildModalContent(modal) {
  const room = ui.room;
  const state = room.state;
  const host = isHost();
  const uid = myUid();
  const closeBtn = `<button type="button" class="icon-btn" id="btn-modal-close" aria-label="${escapeHtml(t('common.close'))}">${ICONS.close}</button>`;

  if (modal.type === 'qr') {
    const url = new URL(window.location.href);
    url.searchParams.set('room', room.code);
    const meta = THEME_META[ui.theme] || THEME_META.kawaii;
    let svgHtml = '';
    try {
      const svg = renderQrSvg(url.toString(), 4, {
        bg: meta.qrBg,
        fg: meta.qrFg,
        ariaLabel: t('modal.qr_title')
      });
      svgHtml = `<div class="qr-box">${svg}</div>`;
    } catch (err) {
      svgHtml = `<div class="form-error">${escapeHtml(formatError(err))}</div>`;
    }
    return `
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(t('modal.qr_title'))}</h2>
        ${closeBtn}
      </div>
      ${svgHtml}
      <p class="modal-body-text">${escapeHtml(t('modal.qr_hint', { code: room.code }))}</p>
      <div class="invite-code-big">${escapeHtml(room.code)}</div>
      <button type="button" class="btn btn-primary btn-block" id="btn-modal-copy-link">${ICONS.copy} ${escapeHtml(t('lobby.copy_link'))}</button>
    `;
  }

  if (modal.type === 'log') {
    const items = (state.log || []).map((entry) => `<div class="log-item">${escapeHtml(formatLogEntry(entry))}</div>`).join('');
    return `
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(t('modal.log_title'))}</h2>
        ${closeBtn}
      </div>
      <div class="log-list">${items || `<div class="modal-body-text">${escapeHtml(t('modal.log_empty'))}</div>`}</div>
    `;
  }

  if (modal.type === 'rename') {
    const target = state.players.find((p) => p.uid === modal.targetUid);
    if (!target) return '';
    const errHtml = ui.renameError ? `<div class="form-error" role="alert">${escapeHtml(ui.renameError)}</div>` : '';
    return `
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(t('modal.rename_title'))}</h2>
        ${closeBtn}
      </div>
      <form id="form-rename" class="modal-actions-stack" novalidate>
        <div class="field">
          <label class="field-label" for="input-rename">${escapeHtml(t('modal.rename_label', { old: target.name }))}</label>
          <input id="input-rename" class="input" type="text" maxlength="20" placeholder="${escapeHtml(t('modal.rename_placeholder'))}" value="${escapeHtml(ui.renameDraft)}" />
        </div>
        ${errHtml}
        <button type="submit" class="btn btn-primary btn-block" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('common.save'))}</button>
      </form>
    `;
  }

  if (modal.type === 'confirm') {
    let title = '';
    let body = '';
    let btnLabel = t('common.confirm');
    if (modal.action === 'close_room') {
      title = t('modal.confirm_close_title');
      body = t('modal.confirm_close_body', { code: room.code });
      btnLabel = t('modal.confirm_close_btn');
    } else if (modal.action === 'leave_room') {
      title = t('modal.confirm_leave_title', { code: room.code });
      body = t('modal.confirm_leave_body');
      btnLabel = t('modal.confirm_leave_btn');
    } else if (modal.action === 'kick') {
      title = t('modal.confirm_kick_title', { name: modal.targetName || '' });
      body = t('modal.confirm_kick_body');
      btnLabel = t('modal.confirm_kick_btn');
    }
    return `
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(title)}</h2>
        ${closeBtn}
      </div>
      <p class="modal-body-text">${escapeHtml(body)}</p>
      <div class="dock-row-2">
        <button type="button" class="btn btn-secondary" id="btn-confirm-cancel">${escapeHtml(t('common.cancel'))}</button>
        <button type="button" class="btn btn-danger" id="btn-confirm-ok" ${ui.busy ? 'disabled' : ''}>${escapeHtml(btnLabel)}</button>
      </div>
    `;
  }

  if (modal.type === 'penalty') {
    const pen = state.pendingPenalties?.[modal.targetUid];
    const target = state.players.find((p) => p.uid === modal.targetUid);
    if (!pen || !target) return '';

    const isPortion = pen.type === 'portion';
    const title = isPortion
      ? (pen.safeMode ? t('penalty.portion_safe_title') : t('penalty.portion_title'))
      : (pen.safeMode ? t('penalty.sip_safe_title') : t('penalty.sip_title'));
    const subtitle = isPortion
      ? (pen.safeMode
          ? t('penalty.portion_safe_sub', { limit: ALCOHOL_PORTION_LIMIT, chips: pen.rebuyAmount || STARTING_CHIPS })
          : t('penalty.portion_sub', { chips: pen.rebuyAmount || STARTING_CHIPS }))
      : (pen.safeMode
          ? t('penalty.sip_safe_sub', { limit: ALCOHOL_PORTION_LIMIT })
          : t('penalty.sip_sub', { limit: ALCOHOL_PORTION_LIMIT }));

    const pips = Array.from({ length: ALCOHOL_PORTION_LIMIT }, (_, i) =>
      `<span class="portion-pip ${i < (target.alcoholPortions || 0) ? 'filled' : ''}"></span>`
    ).join('');

    const dareText = Number.isInteger(pen.dareIndex)
      ? getDareByIndex(pen.dareIndex, getLang())
      : (pen.dare || getDareByIndex(0, getLang()));

    const dareHtml = pen.safeMode
      ? `
        <div class="dare-card">
          <div class="dare-label">${escapeHtml(t('penalty.dare_label'))}</div>
          <div class="dare-text">${escapeHtml(dareText)}</div>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-reroll-dare" ${ui.busy ? 'disabled' : ''}>${ICONS.refresh} ${escapeHtml(t('penalty.reroll'))}</button>
        </div>
      `
      : '';

    const actionsHtml = pen.safeMode
      ? `
        <button type="button" class="btn btn-info-soft btn-block" data-pen-choice="water" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('penalty.btn_water'))}</button>
        <button type="button" class="btn btn-primary btn-block" data-pen-choice="dare" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('penalty.btn_dare'))}</button>
        <button type="button" class="btn btn-ghost btn-block" data-pen-choice="skip" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('penalty.btn_skip'))}</button>
      `
      : `
        <button type="button" class="btn btn-primary btn-block" data-pen-choice="alcohol" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('penalty.btn_alcohol'))}</button>
        <button type="button" class="btn btn-emerald btn-block" data-pen-choice="non_alc" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('penalty.btn_non_alc'))}</button>
        <button type="button" class="btn btn-ghost btn-block" data-pen-choice="skip" ${ui.busy ? 'disabled' : ''}>${escapeHtml(t('penalty.btn_skip'))}</button>
      `;

    return `
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(t('penalty.for_player', { name: target.name }))}</h2>
        ${closeBtn}
      </div>
      <div class="dock-self-bar">
        <span>${escapeHtml(t('penalty.meter', { count: target.alcoholPortions || 0, limit: ALCOHOL_PORTION_LIMIT }))}</span>
        <div class="portion-meter">${pips}</div>
      </div>
      <div class="dare-label">${escapeHtml(title)}</div>
      <p class="modal-body-text">${escapeHtml(subtitle)}</p>
      ${dareHtml}
      <div class="modal-actions-stack">${actionsHtml}</div>
    `;
  }

  if (modal.type === 'settings') {
    const connHtml = ui.backendMode === 'p2p'
      ? `
        <div class="settings-group">
          <div class="settings-label">${escapeHtml(t('modal.conn_section'))}</div>
          <div class="p2p-status-block">
            <span data-conn-label>${escapeHtml(getConnLabel())}</span>
            <span class="mono" data-brokers-label>${escapeHtml(t('modal.brokers_label', { online: ui.connStatus.brokersOnline || 0, total: ui.connStatus.brokersTotal || 2 }))}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-reconnect-now" ${ui.reconnectingNow ? 'disabled' : ''}>
            ${ICONS.refresh} ${escapeHtml(t('modal.reconnect_btn'))}
          </button>
        </div>
      `
      : '';

    const playerRows = state.players.map((p) => {
      const canEdit = host || p.uid === uid;
      const canKick = host && p.uid !== room.hostUid && state.players.length > 1;
      const editBtn = canEdit
        ? `<button type="button" class="mini-btn" data-set-edit="${escapeHtml(p.uid)}" title="${escapeHtml(t('lobby.edit_name'))}" aria-label="${escapeHtml(t('lobby.edit_name'))}">${ICONS.edit}</button>`
        : '';
      const kickBtn = canKick
        ? `<button type="button" class="mini-btn mini-btn-danger" data-set-remove="${escapeHtml(p.uid)}" data-set-remove-name="${escapeHtml(p.name)}" title="${escapeHtml(t('lobby.remove_player'))}" aria-label="${escapeHtml(t('lobby.remove_player'))}">${ICONS.close}</button>`
        : '';
      const pen = state.pendingPenalties?.[p.uid];
      const penBtn = pen && (host || p.uid === uid)
        ? `<button type="button" class="btn btn-warn-soft btn-sm" data-set-penalty="${escapeHtml(p.uid)}">${escapeHtml(t('penalty.banner_btn'))}</button>`
        : '';

      return `
        <div class="setting-player-row">
          <span class="setting-player-name">${escapeHtml(p.name)}</span>
          <div class="roster-controls">${penBtn}${editBtn}${kickBtn}</div>
        </div>
      `;
    }).join('');

    const eveningRows = state.players.map((p) => `
      <div class="evening-row">
        <div class="evening-name-line">
          <span>${escapeHtml(p.name)}</span>
          <span class="mono">${tp('chips', p.chips)}</span>
        </div>
        <div class="evening-metrics">
          <span>${escapeHtml(t('modal.metric_portions'))}: <strong class="mono">${p.alcoholPortions || 0}/${ALCOHOL_PORTION_LIMIT}</strong></span>
          <span>${escapeHtml(t('modal.metric_sips'))}: <strong class="mono">${p.sipsCount || 0}</strong></span>
          <span>${escapeHtml(t('modal.metric_safe'))}: <strong class="mono">${(p.waterCount || 0) + (p.daresCount || 0)}</strong></span>
        </div>
      </div>
    `).join('');

    const dangerHtml = host
      ? `<button type="button" class="btn btn-danger-soft btn-block" id="btn-close-room-host">${escapeHtml(t('modal.close_room'))}</button>`
      : `<button type="button" class="btn btn-danger-soft btn-block" id="btn-leave-room">${escapeHtml(t('modal.leave_room'))}</button>`;

    return `
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(t('modal.settings_title'))}</h2>
        ${closeBtn}
      </div>
      <div class="settings-group">
        <div class="settings-label">${escapeHtml(t('lang.label'))} &amp; ${escapeHtml(t('theme.label'))}</div>
        ${renderPrefSwitchers()}
      </div>
      ${connHtml}
      <div class="settings-group">
        <div class="settings-label">${escapeHtml(t('modal.players_section'))}</div>
        ${playerRows}
      </div>
      <div class="settings-group">
        <div class="settings-label">${escapeHtml(t('modal.evening_section'))}</div>
        ${eveningRows}
      </div>
      <div class="settings-group">
        <div class="settings-label">${escapeHtml(t('modal.danger_section'))}</div>
        ${dangerHtml}
      </div>
    `;
  }

  return '';
}

function dismissActiveModal() {
  const modal = ui.activeModal;
  if (modal?.type === 'penalty' && modal.targetUid) {
    const pen = ui.room?.state?.pendingPenalties?.[modal.targetUid];
    if (pen) ui.dismissedPenaltyKeys.add(getPenaltyKey(pen));
  }
  ui.activeModal = null;
  renderModal();
}

function bindModalEvents(modal) {
  bindPrefSwitcherEvents(modalRoot);

  const backdrop = document.getElementById('modal-backdrop');
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) dismissActiveModal();
    });
  }

  const closeBtn = document.getElementById('btn-modal-close');
  if (closeBtn) closeBtn.addEventListener('click', dismissActiveModal);

  if (modal.type === 'qr') {
    const copyBtn = document.getElementById('btn-modal-copy-link');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        const url = new URL(window.location.href);
        url.searchParams.set('room', ui.room.code);
        copyText(url.toString(), t('lobby.link_copied'));
      });
    }
  }

  if (modal.type === 'rename') {
    const input = document.getElementById('input-rename');
    if (input) {
      input.focus();
      try { input.select(); } catch { /* ignore */ }
      input.addEventListener('input', (e) => {
        ui.renameDraft = e.target.value;
      });
    }
    const form = document.getElementById('form-rename');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const newName = ui.renameDraft.trim().slice(0, 20);
        if (!newName) {
          ui.renameError = t('home.err_name');
          renderModal();
          return;
        }
        const targetUid = modal.targetUid;
        const ok = await runLocked(
          async () => {
            await dispatchCmd('rename_player', { targetUid, name: newName });
            const isSelfSession = ui.backendMode === 'local'
              ? targetUid === ui.room.hostUid
              : targetUid === myUid();
            if (isSelfSession) {
              ui.playerName = newName;
              const s = loadSession();
              if (s) {
                s.playerName = newName;
                saveSession(s);
              }
              if (ui.backend && 'guestName' in ui.backend) {
                ui.backend.guestName = newName;
              }
            }
          },
          {
            onError: (err) => {
              ui.renameError = formatError(err);
            }
          }
        );
        if (ok) {
          ui.renameError = null;
          ui.activeModal = null;
          showToast(t('modal.rename_saved'), 'success', 2000);
          render();
        } else {
          renderModal();
        }
      });
    }
  }

  if (modal.type === 'confirm') {
    const cancel = document.getElementById('btn-confirm-cancel');
    if (cancel) cancel.addEventListener('click', dismissActiveModal);

    const okBtn = document.getElementById('btn-confirm-ok');
    if (okBtn) {
      okBtn.addEventListener('click', async () => {
        if (modal.action === 'close_room') {
          ui.backend?.closeRoomAsHost();
          clearSession();
          teardownBackend();
        } else if (modal.action === 'leave_room') {
          clearSession();
          teardownBackend();
        } else if (modal.action === 'kick') {
          const ok = await runLocked(() => dispatchCmd('remove_player', { targetUid: modal.targetUid }, ui.room.hostUid));
          if (ok) {
            ui.activeModal = null;
            renderModal();
          }
        }
      });
    }
  }

  if (modal.type === 'penalty') {
    const reroll = document.getElementById('btn-reroll-dare');
    if (reroll) {
      reroll.addEventListener('click', () => {
        const targetUid = ui.activeModal?.targetUid;
        if (!targetUid) return;
        runLocked(() => dispatchCmd('reroll_dare', { targetUid }));
      });
    }

    modalRoot.querySelectorAll('[data-pen-choice]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const choice = btn.getAttribute('data-pen-choice');
        const targetUid = ui.activeModal?.targetUid;
        if (!targetUid) return;
        const ok = await runLocked(() => dispatchCmd('resolve_penalty', { targetUid, choice }));
        if (ok) {
          ui.activeModal = null;
          renderModal();
        }
      });
    });
  }

  if (modal.type === 'settings') {
    const reconn = document.getElementById('btn-reconnect-now');
    if (reconn) reconn.addEventListener('click', () => handleReconnectNow());

    modalRoot.querySelectorAll('[data-set-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openRenameModal(btn.getAttribute('data-set-edit')));
    });

    modalRoot.querySelectorAll('[data-set-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.activeModal = {
          type: 'confirm',
          action: 'kick',
          targetUid: btn.getAttribute('data-set-remove'),
          targetName: btn.getAttribute('data-set-remove-name')
        };
        renderModal();
      });
    });

    modalRoot.querySelectorAll('[data-set-penalty]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.activeModal = { type: 'penalty', targetUid: btn.getAttribute('data-set-penalty') };
        renderModal();
      });
    });

    const closeRoom = document.getElementById('btn-close-room-host');
    if (closeRoom) {
      closeRoom.addEventListener('click', () => {
        ui.activeModal = { type: 'confirm', action: 'close_room' };
        renderModal();
      });
    }

    const leaveRoom = document.getElementById('btn-leave-room');
    if (leaveRoom) {
      leaveRoom.addEventListener('click', () => {
        ui.activeModal = { type: 'confirm', action: 'leave_room' };
        renderModal();
      });
    }
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.activeModal) {
    dismissActiveModal();
  }
});

// Boot
const savedSession = loadSession();
if (savedSession?.playerName) {
  ui.playerName = savedSession.playerName;
}
render();
