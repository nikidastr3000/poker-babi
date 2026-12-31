import {
  ALCOHOL_PORTION_LIMIT,
  BIG_BLIND,
  SHOWDOWN_LOSS_SIP_THRESHOLD,
  SMALL_BLIND,
  STARTING_CHIPS,
  STREETS,
  STREET_LABELS,
  getAvailableActions
} from './engine.js';
import { getActiveFirebaseConfig } from './firebase-config.js';
import { getSavedHostRoom } from './p2p.js';
import { createBackend } from './storage.js';
import { renderQrSvg } from './qr.js';

const SESSION_KEY = 'poker_babi_session_v2';
const SOUND_KEY = 'poker_babi_sound_v1';
const LOCAL_SAMPLE_NAMES = ['Аня', 'Боря', 'Вика', 'Дима', 'Лена', 'Макс', 'Оля', 'Петя'];

// In-memory storage fallback for Safari Private Mode & restricted in-app WebViews
const memStore = new Map();

function safeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return memStore.has(key) ? memStore.get(key) : null;
  }
}

function safeSet(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    memStore.set(key, String(val));
  }
}

const ui = {
  backend: null,
  preferredMode: 'p2p', // 'p2p' | 'local' | 'firebase'
  roomCode: null,
  room: null,
  connStatus: { state: 'idle', label: '', peersOnline: 0, wakeLocked: false, brokersOnline: 0 },
  busy: false,

  // Home form state
  homeTab: 'join', // 'join' | 'create'
  playerName: '',
  joinCode: '',
  homeError: null,
  canReclaimName: false,
  localAddName: '',
  manualAddName: '',

  // Table UI transient state
  raiseOpen: false,
  raiseValue: BIG_BLIND,
  allInArmed: false,
  allInArmTimer: null,
  hostProxyOpen: false,
  showdownSelection: {}, // { [potId]: Set<uid> }
  activeModal: null, // null | 'qr' | 'log' | 'settings' | { type: 'penalty', targetUid }
  renderedModalKey: null,
  dismissedPenaltyKey: null,
  localAutoFollow: true,
  soundEnabled: safeGet(SOUND_KEY) !== '0',
  lastNotifiedTurnKey: null,
  lastAnnouncedStreetKey: null
};

const appEl = document.getElementById('app');
const modalRootEl = document.getElementById('modal-root');
const toastContainerEl = document.getElementById('toast-container');

// ==================== ICONS ====================

const ICONS = {
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4M20 17v3"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  log: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  water: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  glass: '<path d="M8 3h8l-1 14a3 3 0 0 1-3 2.75A3 3 0 0 1 9 17L8 3z"/><path d="M6 21h12M8.4 9h7.2"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  volumeOff: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>'
};

function icon(name, extraClass = '') {
  const path = ICONS[name] || '';
  const cls = extraClass ? `icon ${extraClass}` : 'icon';
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function renderBrandChipSvg() {
  return `<svg class="brand-chip" viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="24" cy="24" r="22" fill="#d8a34a"/>
    <circle cx="24" cy="24" r="19" fill="none" stroke="#f3eee2" stroke-width="3" stroke-dasharray="5.2 4.74" stroke-dashoffset="1.2"/>
    <circle cx="24" cy="24" r="15" fill="#0b1612"/>
    <circle cx="24" cy="24" r="12.5" fill="none" stroke="#d8a34a" stroke-width="1" opacity="0.55"/>
    <text x="24" y="29" text-anchor="middle" font-family="JetBrains Mono, ui-monospace, monospace" font-size="13.5" font-weight="700" fill="#f3eee2">20</text>
  </svg>`;
}

// ==================== AUDIO CUES (iOS Safari friendly) ====================

let audioCtx = null;

function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch {
    // ignore unsupported browsers
  }
}

function playTone(freq, durationSec, delaySec = 0, volume = 0.08) {
  if (!ui.soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
  try {
    const now = audioCtx.currentTime + delaySec;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  } catch {
    // ignore audio errors
  }
}

function playTurnCue() {
  playTone(580, 0.09, 0, 0.085);
  playTone(760, 0.12, 0.1, 0.075);
}

function playStreetCue() {
  playTone(440, 0.08, 0, 0.06);
}

// ==================== HELPERS ====================

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
  el.textContent = message;
  const duration = type === 'error' ? 6000 : 3400;
  const timer = setTimeout(() => el.remove(), duration);
  el.addEventListener('click', () => {
    clearTimeout(timer);
    el.remove();
  });
  toastContainerEl.appendChild(el);
}

function vibrate(pattern = 25) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch {
    // ignore unsupported browsers
  }
}

function loadSession() {
  try {
    const raw = safeGet(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(data) {
  try {
    safeSet(SESSION_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

function clearSessionRoom() {
  const s = loadSession() || {};
  saveSession({ playerName: s.playerName || ui.playerName || '' });
}

function getInviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
}

function myUid() {
  return ui.backend?.getUid() || null;
}

function isHost() {
  return Boolean(ui.room && myUid() && ui.room.hostUid === myUid());
}

function isLocalMode() {
  return ui.backend?.mode === 'local';
}

function getMe() {
  if (!ui.room || !myUid()) return null;
  return ui.room.state.players.find((p) => p.uid === myUid()) || null;
}

function clearAllInArm() {
  if (ui.allInArmTimer) {
    clearTimeout(ui.allInArmTimer);
    ui.allInArmTimer = null;
  }
  ui.allInArmed = false;
}

/**
 * Smart raise presets tailored to home-game stacks (e.g., 20-chip preflop -> Мин · 4, 6, 10, Ва-банк · 20).
 */
function buildRaisePresets(opts, actor, potTotal) {
  const min = opts.minRaiseTo;
  const max = opts.maxRaiseTo;
  if (min >= max) {
    return [{ label: 'Ва-банк', value: max }];
  }

  const baseBet = actor?.roundBet || 0;
  const stepSmall = Math.min(max, Math.max(min + BIG_BLIND, baseBet + Math.ceil(potTotal / 2)));
  const potBet = baseBet + potTotal;
  const midStack = Math.round((min + max) / 2);
  const stepMed = Math.min(max, potBet > stepSmall && potBet < max ? potBet : midStack);

  const candidates = [
    { label: 'Мин', value: min },
    { label: `${stepSmall}`, value: stepSmall },
    { label: `${stepMed}`, value: stepMed },
    { label: 'Ва-банк', value: max }
  ];

  const byValue = new Map();
  for (const item of candidates) {
    if (!byValue.has(item.value)) {
      byValue.set(item.value, item);
    } else if (item.label === 'Ва-банк') {
      byValue.get(item.value).label = 'Ва-банк';
    }
  }

  return Array.from(byValue.values()).sort((a, b) => a.value - b.value);
}

// ==================== SURGICAL DOM CONNECTION UPDATES ====================

function getDotClass(st) {
  if (st?.state === 'connected') return 'dot-ok';
  if (st?.state === 'reconnecting' || st?.state === 'connecting') return 'dot-warn';
  return 'dot-off';
}

function getP2pStatusHtml() {
  if (!ui.room) return '';
  if (isHost()) {
    const friends = ui.connStatus.peersOnline || 0;
    const wake = ui.connStatus.wakeLocked ? ' Экран не гаснет автоматически.' : '';
    const connState = ui.connStatus.state === 'reconnecting' ? ' Идёт переподключение к серверу…' : '';
    return `Ваш телефон держит комнату <strong>${escapeHtml(ui.room.code)}</strong> (друзей онлайн: ${friends}).${wake}${connState}`;
  }
  return `Подключение к ведущему: <strong>${escapeHtml(ui.connStatus.label || 'онлайн')}</strong>.`;
}

/**
 * Update topbar dot/badges and Settings status text WITHOUT nuking DOM, scroll, inputs, or modals.
 */
function updateConnectionUiInPlace() {
  if (!ui.room) return;
  const st = ui.connStatus || {};
  const dot = document.querySelector('#btn-room-pill .conn-dot');
  if (dot) {
    dot.className = `conn-dot ${getDotClass(st)}`;
  }

  const slot = document.getElementById('topbar-conn-slot');
  if (slot) {
    if (st.state === 'reconnecting') {
      slot.innerHTML = `<button id="btn-reconn-badge" type="button" class="reconn-badge" title="Нажмите, чтобы переподключиться">Связь…</button>`;
      document.getElementById('btn-reconn-badge')?.addEventListener('click', handleReconnectNow);
    } else if (ui.backend?.mode === 'p2p' && isHost() && st.peersOnline > 0) {
      slot.innerHTML = `<span class="peers-badge tabular">+${st.peersOnline}</span>`;
    } else {
      slot.innerHTML = '';
    }
  }

  const statusBox = document.getElementById('p2p-status-box');
  if (statusBox) {
    statusBox.innerHTML = getP2pStatusHtml();
  }
}

// ==================== BACKEND LIFECYCLE ====================

function teardownBackend() {
  clearAllInArm();
  if (ui.backend) {
    ui.backend.destroy();
    ui.backend = null;
  }
  ui.roomCode = null;
  ui.room = null;
  ui.connStatus = { state: 'idle', label: '', peersOnline: 0, wakeLocked: false, brokersOnline: 0 };
  ui.raiseOpen = false;
  ui.hostProxyOpen = false;
  ui.showdownSelection = {};
  ui.activeModal = null;
  ui.renderedModalKey = null;
  ui.dismissedPenaltyKey = null;
  ui.lastAnnouncedStreetKey = null;
}

function createAndWireBackend(mode) {
  teardownBackend();
  const backend = createBackend(mode);
  ui.backend = backend;
  ui.connStatus = backend.getStatus();

  backend.onStatus((status) => {
    ui.connStatus = status;
    // Update connection indicators surgically instead of full DOM wipe!
    if (ui.room) {
      updateConnectionUiInPlace();
    }
  });

  backend.onClosed((reason) => {
    showToast(reason || 'Комната закрыта', 'info');
    clearSessionRoom();
    teardownBackend();
    render();
  });

  backend.onState((room) => {
    if (!room) {
      clearSessionRoom();
      teardownBackend();
      render();
      return;
    }

    const prevPhase = ui.room?.state?.phase;
    const prevHand = ui.room?.state?.handNumber;
    const prevTurn = ui.room?.state?.turnUid;
    const prevStreet = ui.room?.state?.street;
    ui.room = room;
    ui.roomCode = room.code;

    // Single-phone mode: automatically follow active turn, and hand Showdown to host
    if (backend.mode === 'local' && ui.localAutoFollow) {
      if (
        room.state.phase === 'betting' &&
        room.state.turnUid &&
        room.state.turnUid !== backend.getUid()
      ) {
        backend.setActiveUid(room.state.turnUid);
      } else if (
        room.state.phase === 'showdown' &&
        room.hostUid &&
        room.hostUid !== backend.getUid()
      ) {
        backend.setActiveUid(room.hostUid);
      }
    }

    // Reset transient drawers & arming when phase/hand/turn changes
    if (prevPhase !== room.state.phase || prevHand !== room.state.handNumber) {
      ui.raiseOpen = false;
      ui.hostProxyOpen = false;
      ui.showdownSelection = {};
      clearAllInArm();
    } else if (prevTurn !== room.state.turnUid) {
      ui.raiseOpen = false;
      ui.hostProxyOpen = false;
      clearAllInArm();
    }

    // Announce physical community-card streets when advancing inside a hand
    if (room.state.phase === 'betting' && prevHand === room.state.handNumber && prevStreet !== room.state.street) {
      const sKey = `${room.state.handNumber}_${room.state.street}`;
      if (ui.lastAnnouncedStreetKey !== sKey) {
        ui.lastAnnouncedStreetKey = sKey;
        const prompts = {
          flop: 'Флоп — выложите 3 общие карты',
          turn: 'Тёрн — откройте 4-ю карту',
          river: 'Ривер — откройте 5-ю карту'
        };
        if (prompts[room.state.street]) {
          playStreetCue();
          showToast(prompts[room.state.street], 'info');
        }
      }
    } else if (prevHand !== room.state.handNumber) {
      ui.lastAnnouncedStreetKey = `${room.state.handNumber}_${room.state.street}`;
    }

    // Haptic + audible cue when it becomes your turn (works on iOS Safari!)
    if (room.state.phase === 'betting' && room.state.turnUid === myUid()) {
      const turnKey = `${room.state.handNumber}_${room.state.street}_${room.state.currentBet}_${room.updatedAt}`;
      if (ui.lastNotifiedTurnKey !== turnKey) {
        ui.lastNotifiedTurnKey = turnKey;
        vibrate(30);
        playTurnCue();
      }
    }

    // Auto-open penalty modal for current user if a new penalty appears
    const myPen = room.state.pendingPenalties?.[myUid()];
    if (myPen) {
      const penKey = `${myUid()}_${room.state.handNumber}_${myPen.type}`;
      if (ui.dismissedPenaltyKey !== penKey && !ui.activeModal) {
        ui.activeModal = { type: 'penalty', targetUid: myUid() };
      }
    } else if (
      ui.activeModal &&
      typeof ui.activeModal === 'object' &&
      ui.activeModal.type === 'penalty' &&
      !room.state.pendingPenalties?.[ui.activeModal.targetUid]
    ) {
      ui.activeModal = null;
    }

    render();
  });

  return backend;
}

async function runLocked(fn) {
  if (ui.busy) return;
  ui.busy = true;
  render();
  try {
    await fn();
  } catch (err) {
    console.error(err);
    const msg = err?.message || 'Что-то пошло не так';
    if (!ui.room) {
      ui.homeError = msg;
      ui.canReclaimName = err?.code === 'NAME_IN_USE';
    }
    showToast(msg, 'error');
  } finally {
    ui.busy = false;
    render();
  }
}

// ==================== ROOM ACTIONS ====================

function resolveLaunchMode() {
  if (ui.preferredMode === 'local') return 'local';
  if (getActiveFirebaseConfig()) return 'firebase';
  return 'p2p';
}

async function handleCreateRoom() {
  unlockAudio();
  ui.homeError = null;
  ui.canReclaimName = false;
  const name = ui.playerName.trim();
  if (!name) {
    ui.homeError = 'Введите ваше имя';
    render();
    return;
  }
  const mode = resolveLaunchMode();
  await runLocked(async () => {
    const backend = createAndWireBackend(mode);
    const room = await backend.createRoom(name);
    saveSession({
      playerName: name,
      roomCode: room.code,
      role: 'host',
      mode
    });
    showToast(`Стол ${room.code} открыт`, 'success');
  });
}

async function handleJoinRoom(overrideCode = null, forceReclaim = false) {
  unlockAudio();
  ui.homeError = null;
  ui.canReclaimName = false;
  const name = ui.playerName.trim();
  const code = (overrideCode || ui.joinCode || '').trim().toUpperCase();
  if (!name) {
    ui.homeError = 'Введите ваше имя';
    render();
    return;
  }
  if (code.length < 4) {
    ui.homeError = 'Введите 4-значный код комнаты';
    render();
    return;
  }
  const mode = getActiveFirebaseConfig() ? 'firebase' : 'p2p';
  await runLocked(async () => {
    const backend = createAndWireBackend(mode);
    await backend.joinRoom(code, name, { forceReclaim });
    saveSession({
      playerName: name,
      roomCode: code,
      role: 'guest',
      mode
    });
    showToast(forceReclaim ? `Место «${name}» восстановлено` : `Вы за столом ${code}`, 'success');
  });
}

async function handleResumeSession() {
  unlockAudio();
  ui.homeError = null;
  ui.canReclaimName = false;
  const session = loadSession();
  if (!session?.roomCode) return;
  ui.playerName = session.playerName || ui.playerName;
  const mode = session.mode || resolveLaunchMode();

  await runLocked(async () => {
    const backend = createAndWireBackend(mode);
    if (session.role === 'host') {
      await backend.resumeHostRoom(session.roomCode);
      showToast(`Стол ${session.roomCode} восстановлен`, 'success');
    } else {
      await backend.joinRoom(session.roomCode, session.playerName || 'Игрок');
      showToast(`Снова за столом ${session.roomCode}`, 'success');
    }
  });
}

async function handleReconnectNow() {
  if (!ui.backend || typeof ui.backend.reconnectNow !== 'function') return;
  showToast('Переподключаемся…', 'info');
  try {
    await ui.backend.reconnectNow();
    if (ui.connStatus.state === 'connected') {
      showToast('Связь восстановлена', 'success');
    }
  } catch (err) {
    showToast(err?.message || 'Не удалось переподключиться', 'error');
  }
  updateConnectionUiInPlace();
}

async function dispatchCmd(command, payload = {}, successMsg = null, overrideActorUid = null) {
  if (!ui.backend || !ui.roomCode) return;
  unlockAudio();
  await runLocked(async () => {
    await ui.backend.dispatch(command, payload, overrideActorUid);
    if (successMsg) showToast(successMsg, 'success');
  });
}

async function handleAddLocalPlayer(customName = null) {
  if (!isLocalMode() || !ui.room) return;
  const existingNames = new Set(ui.room.state.players.map((p) => p.name.toLowerCase()));
  const trimmed = (customName || ui.localAddName || '').trim();
  const nextName =
    trimmed ||
    LOCAL_SAMPLE_NAMES.find((n) => !existingNames.has(n.toLowerCase())) ||
    `Игрок ${ui.room.state.players.length + 1}`;
  const botUid = 'local_p_' + Math.random().toString(36).slice(2, 8);
  ui.localAddName = '';
  await dispatchCmd('join', { name: nextName }, `${nextName} за столом`, botUid);
}

async function handleAddManualOnlinePlayer() {
  if (!isHost() || !ui.room) return;
  const name = (ui.manualAddName || '').trim();
  if (!name) {
    showToast('Введите имя игрока', 'error');
    return;
  }
  ui.manualAddName = '';
  await dispatchCmd('host_add_player', { name }, `${name} добавлен(а)`);
}

async function handleCopyInvite() {
  if (!ui.roomCode) return;
  const url = getInviteUrl(ui.roomCode);
  try {
    await navigator.clipboard.writeText(url);
    showToast('Ссылка-приглашение скопирована', 'success');
  } catch {
    showToast(`Код комнаты: ${ui.roomCode}`, 'info');
  }
}

async function handleBetAction(action, raiseTo = null, asHostProxy = false) {
  clearAllInArm();
  ui.raiseOpen = false;
  ui.hostProxyOpen = false;
  const cmd = asHostProxy ? 'host_act_for_turn' : 'bet';
  await dispatchCmd(cmd, { action, raiseTo });
}

async function handleConfirmShowdown() {
  if (!ui.room) return;
  const winnersByPotId = {};
  for (const pot of ui.room.state.pots) {
    const sel = ui.showdownSelection[pot.id];
    winnersByPotId[pot.id] = sel ? Array.from(sel) : [];
  }
  await dispatchCmd('resolve_showdown', { winnersByPotId });
}

// ==================== RENDERING ====================

function render() {
  const prevScrollY = window.scrollY;
  if (!ui.room && ui.roomCode) {
    renderConnecting();
  } else if (!ui.room) {
    renderHome();
  } else if (ui.room.state.phase === 'lobby') {
    renderLobby();
  } else {
    renderTable();
  }
  renderModal();
  if (ui.room && prevScrollY > 0) {
    window.scrollTo({ top: prevScrollY, behavior: 'instant' });
  }
}

function renderConnecting() {
  appEl.innerHTML = `
    <section class="connecting-view">
      <span class="spinner spinner-lg" aria-hidden="true"></span>
      <div class="connecting-code">${escapeHtml(ui.roomCode)}</div>
      <p class="connecting-text">Подключаемся к столу…</p>
      <button id="btn-cancel-connect" class="btn btn-sm btn-ghost">Отмена</button>
    </section>
  `;
  document.getElementById('btn-cancel-connect')?.addEventListener('click', () => {
    teardownBackend();
    render();
  });
}

function canResumeSavedSession(session) {
  if (!session?.roomCode) return false;
  if (session.mode === 'p2p' && session.role === 'host') {
    return Boolean(getSavedHostRoom(session.roomCode));
  }
  return true;
}

function renderHome() {
  const session = loadSession();
  const canResume = canResumeSavedSession(session);
  const isLocal = ui.preferredMode === 'local';

  appEl.innerHTML = `
    <section class="home-view">
      <header class="brand-header">
        ${renderBrandChipSvg()}
        <div class="brand-title">
          <h1>Фишки для покера</h1>
          <p class="brand-subtitle">Живые карты — фишки и банки в телефоне</p>
          <p class="brand-specs">${STARTING_CHIPS} фишек · Блайнды ${SMALL_BLIND}/${BIG_BLIND} · Лимит ${ALCOHOL_PORTION_LIMIT}</p>
        </div>
      </header>

      ${
        canResume
          ? `
        <div class="resume-bar">
          <div class="resume-info">
            <strong>Вернуться в <span class="mono">${escapeHtml(session.roomCode)}</span></strong>
            <span>${session.role === 'host' ? 'Ведущий' : 'Игрок'} · ${escapeHtml(session.playerName || 'Игрок')}</span>
          </div>
          <button id="btn-resume" class="btn btn-sm btn-primary" ${ui.busy ? 'disabled' : ''}>Войти</button>
        </div>
      `
          : ''
      }

      <div class="entry-panel">
        ${
          !isLocal
            ? `
          <div class="tab-switch" role="tablist">
            <button id="tab-join" type="button" role="tab" aria-selected="${ui.homeTab === 'join'}" class="${ui.homeTab === 'join' ? 'active' : ''}">
              Войти
            </button>
            <button id="tab-create" type="button" role="tab" aria-selected="${ui.homeTab === 'create'}" class="${ui.homeTab === 'create' ? 'active' : ''}">
              Создать
            </button>
          </div>
        `
            : ''
        }

        <form id="home-form" class="entry-form" novalidate>
          <div class="field">
            <label for="input-name">${isLocal ? 'Имя ведущего' : 'Имя за столом'}</label>
            <input
              id="input-name"
              class="input"
              type="text"
              maxlength="20"
              autocomplete="nickname"
              placeholder="Например, Никита"
              value="${escapeHtml(ui.playerName)}"
            />
          </div>

          ${
            !isLocal && ui.homeTab === 'join'
              ? `
            <div class="field">
              <label for="input-code">Код комнаты</label>
              <input
                id="input-code"
                class="input input-code"
                type="text"
                maxlength="6"
                autocomplete="off"
                autocapitalize="characters"
                placeholder="K7M4"
                value="${escapeHtml(ui.joinCode)}"
              />
            </div>
          `
              : ''
          }

          ${
            ui.homeError
              ? `
            <div class="form-error" role="alert">
              <p>${escapeHtml(ui.homeError)}</p>
              ${
                ui.canReclaimName && !isLocal && ui.homeTab === 'join'
                  ? `<button id="btn-reclaim-seat" type="button" class="btn btn-sm btn-secondary btn-full" ${ui.busy ? 'disabled' : ''}>Занять своё место</button>`
                  : ''
              }
            </div>
          `
              : ''
          }

          ${
            !isLocal && ui.homeTab === 'join'
              ? `
            <button id="btn-submit-join" type="submit" class="btn btn-primary btn-full" ${ui.busy ? 'disabled' : ''}>
              ${ui.busy ? '<span class="spinner" aria-hidden="true"></span>Подключаемся…' : 'Войти за стол'}
            </button>
          `
              : `
            <button id="btn-submit-create" type="submit" class="btn btn-primary btn-full" ${ui.busy ? 'disabled' : ''}>
              ${
                ui.busy
                  ? '<span class="spinner" aria-hidden="true"></span>Открываем стол…'
                  : isLocal
                    ? 'Открыть стол на этом телефоне'
                    : 'Создать комнату'
              }
            </button>
          `
          }
        </form>
      </div>

      <div class="mode-selector" role="radiogroup" aria-label="Режим игры">
        <button id="mode-p2p" class="mode-option ${!isLocal ? 'active' : ''}" type="button" role="radio" aria-checked="${!isLocal}">
          <strong>У каждого свой телефон</strong>
          <span>Работает на Safari, Chrome, Firefox и через мобильный интернет</span>
        </button>
        <button id="mode-local" class="mode-option ${isLocal ? 'active' : ''}" type="button" role="radio" aria-checked="${isLocal}">
          <strong>Один телефон на столе</strong>
          <span>Все ходят с одного экрана — работает даже без интернета</span>
        </button>
      </div>

      <details class="rules-disclosure">
        <summary>
          <span>Правила стола</span>
          ${icon('chevronDown', 'disclosure-chevron')}
        </summary>
        <dl class="rules-grid">
          <div>
            <dt>Старт и блайнды</dt>
            <dd>${STARTING_CHIPS} фишек, блайнды ${SMALL_BLIND}/${BIG_BLIND}, побочные банки.</dd>
          </div>
          <div>
            <dt>Нет фишек</dt>
            <dd>Порция (или б/а / пропуск), затем +${STARTING_CHIPS}.</dd>
          </div>
          <div>
            <dt>${SHOWDOWN_LOSS_SIP_THRESHOLD} поражения</dt>
            <dd>На вскрытии подряд — глоток. Пас не считается.</dd>
          </div>
          <div>
            <dt>Лимит ${ALCOHOL_PORTION_LIMIT} порции</dt>
            <dd>Глотки не в счёт. Дальше — вода или задание.</dd>
          </div>
        </dl>
      </details>
    </section>
  `;

  document.getElementById('tab-join')?.addEventListener('click', () => {
    ui.homeTab = 'join';
    ui.homeError = null;
    ui.canReclaimName = false;
    render();
  });
  document.getElementById('tab-create')?.addEventListener('click', () => {
    ui.homeTab = 'create';
    ui.homeError = null;
    ui.canReclaimName = false;
    render();
  });
  document.getElementById('mode-p2p')?.addEventListener('click', () => {
    ui.preferredMode = 'p2p';
    ui.homeError = null;
    ui.canReclaimName = false;
    render();
  });
  document.getElementById('mode-local')?.addEventListener('click', () => {
    ui.preferredMode = 'local';
    ui.homeError = null;
    ui.canReclaimName = false;
    render();
  });
  document.getElementById('input-name')?.addEventListener('input', (e) => {
    ui.playerName = e.target.value;
    if (ui.homeError) {
      ui.homeError = null;
      ui.canReclaimName = false;
      document.querySelector('.form-error')?.remove();
    }
  });
  document.getElementById('input-code')?.addEventListener('input', (e) => {
    ui.joinCode = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    e.target.value = ui.joinCode;
    if (ui.homeError) {
      ui.homeError = null;
      ui.canReclaimName = false;
      document.querySelector('.form-error')?.remove();
    }
  });
  document.getElementById('btn-reclaim-seat')?.addEventListener('click', () => {
    handleJoinRoom(null, true);
  });
  document.getElementById('home-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!isLocal && ui.homeTab === 'join') handleJoinRoom();
    else handleCreateRoom();
  });
  document.getElementById('btn-resume')?.addEventListener('click', handleResumeSession);
}

function renderTopbar(contextText) {
  const undoCount = ui.room?.history?.length || 0;
  const st = ui.connStatus || {};
  const dotClass = getDotClass(st);

  return `
    <header class="topbar">
      <div class="topbar-left">
        <button id="btn-room-pill" class="room-pill" title="Код комнаты и QR" aria-label="Код комнаты ${escapeHtml(ui.room.code)} и QR-код">
          <span class="conn-dot ${dotClass}" aria-hidden="true"></span>
          <span>${escapeHtml(ui.room.code)}</span>
          ${!isLocalMode() ? icon('qr', 'icon-sm') : ''}
        </button>
        <span class="topbar-context">${escapeHtml(contextText)}</span>
        <span id="topbar-conn-slot">
          ${
            st.state === 'reconnecting'
              ? '<button id="btn-reconn-badge" type="button" class="reconn-badge" title="Нажмите, чтобы переподключиться">Связь…</button>'
              : ui.backend?.mode === 'p2p' && isHost() && st.peersOnline > 0
                ? `<span class="peers-badge tabular">+${st.peersOnline}</span>`
                : ''
          }
        </span>
      </div>
      <div class="topbar-actions">
        ${
          isHost() && undoCount > 0
            ? `<button id="btn-top-undo" class="icon-btn" title="Отменить последний шаг" aria-label="Отменить последний шаг (${undoCount})" ${ui.busy ? 'disabled' : ''}>
                 ${icon('undo')}
                 <span class="count-badge tabular">${undoCount}</span>
               </button>`
            : ''
        }
        <button id="btn-top-sound" class="icon-btn" title="${ui.soundEnabled ? 'Выключить звук хода' : 'Включить звук хода'}" aria-label="${ui.soundEnabled ? 'Выключить звук хода' : 'Включить звук хода'}">
          ${icon(ui.soundEnabled ? 'volume' : 'volumeOff')}
        </button>
        <button id="btn-top-log" class="icon-btn" title="История стола" aria-label="История стола">${icon('log')}</button>
        <button id="btn-top-settings" class="icon-btn" title="Настройки стола" aria-label="Настройки стола">${icon('settings')}</button>
      </div>
    </header>
  `;
}

function renderLocalSwitcherBar() {
  if (!isLocalMode() || !ui.room) return '';
  const players = ui.room.state.players;
  const activeUid = myUid();
  return `
    <div class="demo-strip">
      <div class="demo-strip-head">
        <span class="demo-label">Один телефон · активный игрок</span>
        <label class="demo-autofollow">
          <input id="chk-local-autofollow" type="checkbox" ${ui.localAutoFollow ? 'checked' : ''} />
          Авто-ход
        </label>
      </div>
      <div class="demo-pills">
        ${players
          .map(
            (p) => `
          <button
            class="demo-player-chip ${p.uid === activeUid ? 'active' : ''}"
            data-local-uid="${escapeHtml(p.uid)}"
          >
            ${p.isHost ? '<span class="demo-host-dot" aria-hidden="true"></span>' : ''}${escapeHtml(p.name)}
          </button>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

function bindTopbarEvents() {
  document.getElementById('btn-room-pill')?.addEventListener('click', () => {
    ui.activeModal = 'qr';
    renderModal();
  });
  document.getElementById('btn-reconn-badge')?.addEventListener('click', handleReconnectNow);
  document.getElementById('btn-top-undo')?.addEventListener('click', () => {
    dispatchCmd('undo', {}, 'Последний шаг отменён');
  });
  document.getElementById('btn-top-sound')?.addEventListener('click', () => {
    ui.soundEnabled = !ui.soundEnabled;
    safeSet(SOUND_KEY, ui.soundEnabled ? '1' : '0');
    if (ui.soundEnabled) {
      unlockAudio();
      playStreetCue();
    }
    const btn = document.getElementById('btn-top-sound');
    if (btn) {
      const label = ui.soundEnabled ? 'Выключить звук хода' : 'Включить звук хода';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.innerHTML = icon(ui.soundEnabled ? 'volume' : 'volumeOff');
    }
  });
  document.getElementById('btn-top-log')?.addEventListener('click', () => {
    ui.activeModal = 'log';
    renderModal();
  });
  document.getElementById('btn-top-settings')?.addEventListener('click', () => {
    ui.activeModal = 'settings';
    renderModal();
  });
  document.getElementById('chk-local-autofollow')?.addEventListener('change', (e) => {
    ui.localAutoFollow = e.target.checked;
  });
  document.querySelectorAll('[data-local-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-local-uid');
      ui.localAutoFollow = false;
      ui.backend.setActiveUid(targetUid);
      render();
    });
  });
}

function renderLobby() {
  const players = ui.room.state.players;
  const host = isHost();
  const canStart = players.length >= 2;
  const p2pHost = ui.backend?.mode === 'p2p' && host;

  appEl.innerHTML = `
    ${renderTopbar('Лобби')}
    ${renderLocalSwitcherBar()}
    <section class="lobby-body">
      ${
        !isLocalMode()
          ? `
        <div class="invite-hero">
          <span class="invite-label">Код комнаты</span>
          <div class="invite-code-big">${escapeHtml(ui.room.code)}</div>
          <div class="invite-btns">
            <button id="btn-copy-link" class="btn btn-sm btn-secondary">
              ${icon('copy', 'icon-sm')}
              <span>Ссылка</span>
            </button>
            <button id="btn-show-qr" class="btn btn-sm btn-secondary">
              ${icon('qr', 'icon-sm')}
              <span>QR-код</span>
            </button>
          </div>
          ${
            p2pHost
              ? '<p class="host-keep-tip">Ваш телефон держит стол — не закрывайте вкладку во время игры.</p>'
              : ''
          }
        </div>
      `
          : ''
      }

      <div class="roster-panel">
        <div class="roster-head">
          <h2>Рассадка · ${players.length}</h2>
          <span>По часовой стрелке</span>
        </div>

        ${players
          .map(
            (p, idx) => `
          <div class="roster-row">
            <div class="roster-left">
              <span class="seat-num-mono tabular">${String(idx + 1).padStart(2, '0')}</span>
              <div class="roster-name-wrap">
                <div class="roster-name-line">
                  <strong>${escapeHtml(p.name)}</strong>
                  ${p.uid === myUid() ? '<span class="seat-me-tag">вы</span>' : ''}
                </div>
                ${p.isHost ? '<span class="roster-role">ведущий</span>' : ''}
              </div>
            </div>
            ${
              host
                ? `
              <div class="seat-controls">
                <button class="mini-btn" data-move-up="${escapeHtml(p.uid)}" ${idx === 0 || ui.busy ? 'disabled' : ''} aria-label="Поднять ${escapeHtml(p.name)} выше">${icon('chevronUp', 'icon-sm')}</button>
                <button class="mini-btn" data-move-down="${escapeHtml(p.uid)}" ${idx === players.length - 1 || ui.busy ? 'disabled' : ''} aria-label="Опустить ${escapeHtml(p.name)} ниже">${icon('chevronDown', 'icon-sm')}</button>
                ${
                  p.uid !== myUid()
                    ? `<button class="mini-btn danger" data-remove-uid="${escapeHtml(p.uid)}" ${ui.busy ? 'disabled' : ''} aria-label="Удалить ${escapeHtml(p.name)}">${icon('close', 'icon-sm')}</button>`
                    : '<span class="mini-btn-spacer" aria-hidden="true"></span>'
                }
              </div>
            `
                : `<span class="roster-stack-hint tabular">${p.chips}</span>`
            }
          </div>
        `
          )
          .join('')}

        ${
          !canStart
            ? `<div class="roster-empty">${host ? 'Нужен ещё минимум один игрок за столом' : 'Ожидаем остальных игроков…'}</div>`
            : ''
        }

        ${
          isLocalMode()
            ? `
          <div class="add-local-row">
            <input
              id="input-local-player"
              class="input input-sm"
              type="text"
              maxlength="20"
              placeholder="Имя друга"
              value="${escapeHtml(ui.localAddName)}"
            />
            <button id="btn-add-local-player" class="btn btn-sm btn-secondary" ${ui.busy ? 'disabled' : ''}>
              ${icon('plus', 'icon-sm')}
              <span>Добавить</span>
            </button>
          </div>
        `
            : host
              ? `
          <details class="add-manual-disclosure">
            <summary>
              <span>+ Добавить игрока без телефона</span>
              ${icon('chevronDown', 'disclosure-chevron icon-sm')}
            </summary>
            <div class="add-local-row">
              <input
                id="input-manual-player"
                class="input input-sm"
                type="text"
                maxlength="20"
                placeholder="Имя игрока"
                value="${escapeHtml(ui.manualAddName)}"
              />
              <button id="btn-add-manual-player" class="btn btn-sm btn-secondary" ${ui.busy ? 'disabled' : ''}>
                ${icon('plus', 'icon-sm')}
                <span>Добавить</span>
              </button>
            </div>
          </details>
        `
              : ''
        }
      </div>
    </section>

    <footer class="action-dock">
      ${
        host
          ? `
        <button id="btn-start-game" class="btn btn-primary btn-full" ${!canStart || ui.busy ? 'disabled' : ''}>
          ${canStart ? 'Начать раздачу' : 'Нужно минимум 2 игрока'}
        </button>
      `
          : `
        <div class="waiting-bar">
          <span class="waiting-text">Ждём, пока ведущий начнёт раздачу…</span>
        </div>
      `
      }
    </footer>
  `;

  bindTopbarEvents();
  document.getElementById('btn-copy-link')?.addEventListener('click', handleCopyInvite);
  document.getElementById('btn-show-qr')?.addEventListener('click', () => {
    ui.activeModal = 'qr';
    renderModal();
  });
  document.getElementById('input-local-player')?.addEventListener('input', (e) => {
    ui.localAddName = e.target.value;
  });
  document.getElementById('input-local-player')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddLocalPlayer();
    }
  });
  document.getElementById('btn-add-local-player')?.addEventListener('click', () => handleAddLocalPlayer());
  document.getElementById('input-manual-player')?.addEventListener('input', (e) => {
    ui.manualAddName = e.target.value;
  });
  document.getElementById('input-manual-player')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddManualOnlinePlayer();
    }
  });
  document.getElementById('btn-add-manual-player')?.addEventListener('click', handleAddManualOnlinePlayer);
  document.getElementById('btn-start-game')?.addEventListener('click', () => {
    dispatchCmd('start_hand');
  });

  document.querySelectorAll('[data-move-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dispatchCmd('move_seat', { targetUid: btn.getAttribute('data-move-up'), direction: -1 });
    });
  });
  document.querySelectorAll('[data-move-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dispatchCmd('move_seat', { targetUid: btn.getAttribute('data-move-down'), direction: 1 });
    });
  });
  document.querySelectorAll('[data-remove-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dispatchCmd('remove_player', { targetUid: btn.getAttribute('data-remove-uid') });
    });
  });
}

function renderStreetRail(state) {
  if (state.phase === 'showdown') {
    return `<div class="phase-label-row">Вскрытие карт</div>`;
  }
  if (state.phase === 'hand_over') {
    return `<div class="phase-label-row hand-over">Раздача завершена</div>`;
  }
  const activeIdx = STREETS.indexOf(state.street);
  return `
    <div class="street-rail" aria-label="Этап торговли">
      ${STREETS.map((streetKey, idx) => {
        const cls = idx < activeIdx ? 'is-done' : idx === activeIdx ? 'is-active' : '';
        return `<span class="street-step ${cls}">${STREET_LABELS[streetKey]}</span>`;
      }).join('')}
    </div>
  `;
}

function renderStatusText(state, isMyTurn, opts) {
  if (isMyTurn) {
    if (opts.canCheck) {
      return `Твой ход <span class="status-strip-hint">· можно чек</span>`;
    }
    if (opts.canCall) {
      return `Твой ход <span class="status-strip-hint tabular">· колл ${opts.callAmount}</span>`;
    }
    return 'Твой ход';
  }
  if (state.phase === 'betting') {
    const turnPlayer = state.players.find((p) => p.uid === state.turnUid);
    return escapeHtml(turnPlayer ? `Ход: ${turnPlayer.name}` : state.banner || '');
  }
  return escapeHtml(state.banner || '');
}

function renderTable() {
  const state = ui.room.state;
  const uid = myUid();
  const host = isHost();
  const isMyTurn = state.phase === 'betting' && state.turnUid === uid;
  const actingAsProxy = Boolean(host && !isMyTurn && state.phase === 'betting' && ui.hostProxyOpen && state.turnUid);
  const effectiveActorUid = actingAsProxy ? state.turnUid : uid;

  const myPenalty = state.pendingPenalties?.[uid] || null;
  const allPenalties = Object.values(state.pendingPenalties || {});

  const opts = getAvailableActions(state, effectiveActorUid);
  if (opts.canRaise) {
    if (ui.raiseValue < opts.minRaiseTo || ui.raiseValue > opts.maxRaiseTo) {
      ui.raiseValue = opts.minRaiseTo;
    }
  }

  appEl.innerHTML = `
    ${renderTopbar(`Раздача #${state.handNumber}`)}
    ${renderLocalSwitcherBar()}

    <section class="table-body">
      <div class="table-stage">
        ${renderStreetRail(state)}

        <div class="pot-display">
          <span class="pot-label">Банк</span>
          <span class="pot-value tabular">${state.potTotal}</span>
          <span class="pot-meta tabular">Блайнды ${SMALL_BLIND}/${BIG_BLIND}${state.currentBet > 0 ? ` · Ставка ${state.currentBet}` : ''}</span>
        </div>

        ${
          state.pots.length > 1
            ? `
          <div class="sidepots-strip">
            ${state.pots
              .map(
                (pot) => `<span class="sidepot-pill tabular">${escapeHtml(pot.label)}: ${pot.amount}</span>`
              )
              .join('')}
          </div>
        `
            : ''
        }

        <div class="status-strip ${isMyTurn ? 'my-turn' : ''}">
          ${renderStatusText(state, isMyTurn, opts)}
        </div>
      </div>

      ${
        myPenalty
          ? `
        <div class="penalty-banner ${myPenalty.safeMode ? 'safe' : ''}">
          <div class="penalty-banner-text">
            <strong>${escapeHtml(myPenalty.title)}</strong>
            <span>${myPenalty.rebuyAmount > 0 ? `Подтверди для +${myPenalty.rebuyAmount} фишек` : 'Открой карточку стола'}</span>
          </div>
          <button id="btn-open-my-penalty" class="btn btn-sm ${myPenalty.safeMode ? 'btn-safe' : 'btn-primary'}">Открыть</button>
        </div>
      `
          : ''
      }

      <div class="seats-ledger" aria-label="Игроки за столом">
        <div class="ledger-head">
          <span>За столом · ${state.players.length}</span>
          <span>Фишки</span>
        </div>
        ${state.players.map((p, idx) => renderPlayerRow(p, idx, state, uid)).join('')}
      </div>
    </section>

    <footer class="action-dock">
      ${renderActionDock(state, opts, allPenalties, actingAsProxy, effectiveActorUid)}
    </footer>
  `;

  bindTopbarEvents();
  bindTableEvents(state, opts, actingAsProxy);
}

function renderPlayerRow(p, idx, state, uid) {
  const isTurn = state.phase === 'betting' && state.turnUid === p.uid;
  const isMe = p.uid === uid;
  const isDealer = idx === state.dealerIndex;
  const isSB = p.uid === state.sbUid && state.phase !== 'lobby';
  const isBB = p.uid === state.bbUid && state.phase !== 'lobby';
  const pen = state.pendingPenalties?.[p.uid] || null;
  const safeReached = (p.alcoholPortions || 0) >= ALCOHOL_PORTION_LIMIT;
  const didCheck =
    state.phase === 'betting' && p.inHand && !p.folded && !p.allIn && p.actedThisRound && p.roundBet === 0;

  const rowClasses = [
    'seat-row',
    isMe ? 'is-me' : '',
    isTurn ? 'is-turn' : '',
    p.folded && state.phase !== 'hand_over' ? 'is-folded' : '',
    p.allIn && !p.folded && state.phase !== 'hand_over' ? 'is-allin' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const metaParts = [];
  if (p.roundBet > 0) {
    const checkMark =
      state.phase === 'betting' && p.actedThisRound ? `${icon('check', 'icon-xs')} ` : '';
    metaParts.push(`<span class="bet-badge tabular">${checkMark}Ставка ${p.roundBet}</span>`);
  }
  if ((p.alcoholPortions || 0) > 0) {
    metaParts.push(
      safeReached
        ? `<span class="party-stat safe">${icon('water', 'icon-sm')}<span>Вода / задания</span></span>`
        : `<span class="party-stat tabular">${icon('glass', 'icon-sm')}<span>${p.alcoholPortions}/${ALCOHOL_PORTION_LIMIT}</span></span>`
    );
  }
  if ((p.showdownLossStreak || 0) > 0) {
    metaParts.push(
      `<span class="party-stat tabular ${p.showdownLossStreak >= 2 ? 'warn' : ''}">${p.showdownLossStreak}/${SHOWDOWN_LOSS_SIP_THRESHOLD} вскр.</span>`
    );
  }

  return `
    <div class="${rowClasses}">
      <div class="seat-marker">
        ${
          isDealer
            ? '<span class="dealer-puck" title="Дилер">D</span>'
            : `<span class="seat-index tabular">${idx + 1}</span>`
        }
      </div>

      <div class="seat-body">
        <div class="seat-name-row">
          <span class="seat-name">${escapeHtml(p.name)}</span>
          ${isMe ? '<span class="seat-me-tag">вы</span>' : ''}
          ${p.isHost ? '<span class="seat-host-tag">вед.</span>' : ''}
          ${isSB ? '<span class="badge badge-blind">МБ</span>' : ''}
          ${isBB ? '<span class="badge badge-bb">ББ</span>' : ''}
          ${didCheck ? '<span class="badge badge-check">Чек</span>' : ''}
          ${p.allIn && !p.folded && state.phase !== 'hand_over' ? '<span class="badge badge-allin">Ва-банк</span>' : ''}
          ${p.folded && state.phase !== 'hand_over' ? `<span class="badge badge-fold">${p.inHand ? 'Пас' : 'Ждёт'}</span>` : ''}
          ${
            pen
              ? `<button class="tag-penalty ${pen.safeMode ? 'safe' : ''}" data-open-penalty="${escapeHtml(p.uid)}">${pen.rebuyAmount > 0 ? `+${pen.rebuyAmount}` : 'Глоток'}</button>`
              : ''
          }
        </div>
        ${metaParts.length > 0 ? `<div class="seat-meta-row">${metaParts.join('')}</div>` : ''}
      </div>

      <div class="seat-stack tabular ${p.chips === 0 ? 'zero' : ''}">${p.chips}</div>
    </div>
  `;
}

function renderActionDock(state, opts, allPenalties, actingAsProxy, effectiveActorUid) {
  const host = isHost();

  // 1. BETTING PHASE
  if (state.phase === 'betting') {
    const turnPlayer = state.players.find((p) => p.uid === state.turnUid);

    if (!opts.isMyTurn) {
      return `
        <div class="waiting-bar">
          <span class="waiting-text">Ходит ${escapeHtml(turnPlayer?.name || 'игрок')}…</span>
          <div class="waiting-actions">
            ${
              host && !isLocalMode()
                ? `<button id="btn-host-proxy-open" class="btn btn-sm btn-ghost" title="Если телефон игрока разрядился">За игрока</button>`
                : ''
            }
            ${
              host && ui.room.history.length > 0
                ? `<button id="btn-dock-undo" class="btn btn-sm btn-ghost" ${ui.busy ? 'disabled' : ''}>${icon('undo', 'icon-sm')}<span>Отмена</span></button>`
                : ''
            }
          </div>
        </div>
      `;
    }

    const actor = state.players.find((p) => p.uid === effectiveActorUid) || getMe();
    const raiseBtnLabel = state.currentBet === 0 ? 'Ставка' : 'Повысить';
    const presets = opts.canRaise ? buildRaisePresets(opts, actor, state.potTotal) : [];

    const proxyBanner = actingAsProxy
      ? `
        <div class="proxy-banner">
          <span>Ход за игрока: <strong>${escapeHtml(actor?.name || '')}</strong></span>
          <button id="btn-host-proxy-close" type="button" class="btn btn-sm btn-ghost">Скрыть</button>
        </div>
      `
      : '';

    const selfBar =
      !actingAsProxy && actor
        ? `
        <div class="dock-self-bar tabular">
          <span>Твой стек: <strong>${actor.chips}</strong></span>
          <span>${opts.canCheck ? 'Можно чек' : opts.canCall ? `До кола: <strong>${opts.callAmount}</strong>` : ''}</span>
        </div>
      `
        : '';

    if (ui.raiseOpen && opts.canRaise) {
      return `
        ${proxyBanner}
        <div class="raise-drawer">
          <div class="raise-top">
            <span>${state.currentBet === 0 ? 'Размер ставки' : 'Повысить до'}</span>
            <strong id="raise-value-label" class="tabular">${ui.raiseValue}</strong>
          </div>
          <div class="raise-slider-row">
            <button id="btn-raise-minus" class="stepper-btn" type="button" aria-label="Уменьшить ставку">${icon('minus')}</button>
            <input
              id="input-raise-range"
              class="raise-range"
              type="range"
              min="${opts.minRaiseTo}"
              max="${opts.maxRaiseTo}"
              step="1"
              value="${ui.raiseValue}"
              aria-label="Сумма ставки"
            />
            <button id="btn-raise-plus" class="stepper-btn" type="button" aria-label="Увеличить ставку">${icon('plus')}</button>
          </div>
          <div class="raise-presets">
            ${presets
              .map(
                (pr) => `
              <button
                type="button"
                class="preset-btn tabular ${ui.raiseValue === pr.value ? 'active' : ''}"
                data-preset="${pr.value}"
              >${escapeHtml(pr.label)}${pr.label === String(pr.value) ? '' : ` · ${pr.value}`}</button>
            `
              )
              .join('')}
          </div>
          <div class="dock-row">
            <button id="btn-raise-cancel" type="button" class="btn btn-sm btn-ghost">Отмена</button>
            <button id="btn-raise-confirm" type="button" class="btn btn-sm btn-primary tabular" ${ui.busy ? 'disabled' : ''}>
              ${state.currentBet === 0 ? 'Поставить' : 'Повысить до'} ${ui.raiseValue}
            </button>
          </div>
        </div>
      `;
    }

    // Middle mutually-exclusive button: either Check OR Call (never both!)
    const middleBtn = opts.canCheck
      ? `<button id="btn-act-check" class="btn btn-call" ${ui.busy ? 'disabled' : ''}>Чек</button>`
      : `<button id="btn-act-call" class="btn btn-call tabular" ${!opts.canCall || ui.busy ? 'disabled' : ''}>${
          opts.isCallAllIn ? `Колл ${opts.callAmount} · Ва-банк` : `Колл ${opts.callAmount}`
        }</button>`;

    const allInClass = ui.allInArmed ? 'btn btn-danger btn-armed tabular' : 'btn btn-danger tabular';
    const allInText = ui.allInArmed ? `Подтвердить · ${opts.allInAmount}` : `Ва-банк (${opts.allInAmount})`;

    // Right slot: Raise when allowed, All-in when player can shove but not min-raise,
    // or omitted when Call itself is already an all-in (prevents duplicate button!)
    let rightBtn = '';
    if (opts.canRaise) {
      rightBtn = `<button id="btn-act-raise" class="btn btn-primary" ${ui.busy ? 'disabled' : ''}>${raiseBtnLabel}</button>`;
    } else if (!opts.isCallAllIn && opts.canAllIn) {
      rightBtn = `<button id="btn-act-allin" class="${allInClass}" ${ui.busy ? 'disabled' : ''}>${allInText}</button>`;
    }

    const primaryRowClass = rightBtn ? 'bet-primary-row' : 'bet-primary-row two-col';

    return `
      ${proxyBanner}
      ${selfBar}
      <div class="${primaryRowClass}">
        <button id="btn-act-fold" class="btn btn-secondary" ${!opts.canFold || ui.busy ? 'disabled' : ''}>Пас</button>
        ${middleBtn}
        ${rightBtn}
      </div>

      ${
        opts.canRaise && opts.canAllIn
          ? `<button id="btn-act-allin" class="${
              ui.allInArmed ? 'btn btn-danger btn-full btn-armed tabular' : 'btn btn-danger-outline btn-full tabular'
            }" ${ui.busy ? 'disabled' : ''}>${
              ui.allInArmed ? `Подтвердить ва-банк · ${opts.allInAmount}` : `Ва-банк · ${opts.allInAmount}`
            }</button>`
          : ''
      }
    `;
  }

  // 2. SHOWDOWN PHASE
  if (state.phase === 'showdown') {
    if (!host) {
      return `
        <div class="waiting-bar">
          <span class="waiting-text">Вскрытие — ведущий отмечает победителя…</span>
        </div>
      `;
    }

    const allPotsSelected = state.pots.every(
      (pot) => ui.showdownSelection[pot.id] && ui.showdownSelection[pot.id].size > 0
    );

    let confirmLabel = 'Присудить банк';
    if (allPotsSelected && state.pots.length === 1) {
      const pot = state.pots[0];
      const names = Array.from(ui.showdownSelection[pot.id])
        .map((id) => state.players.find((x) => x.uid === id)?.name || 'Игрок')
        .join(', ');
      confirmLabel = `Отдать ${pot.amount} → ${names}`;
    }

    return `
      <div class="showdown-panel">
        <p class="showdown-hint">Выберите победителя для каждого банка (несколько — при ничьей):</p>
        ${state.pots
          .map((pot) => {
            const selectedSet = ui.showdownSelection[pot.id] || new Set();
            return `
            <div class="showdown-pot">
              <div class="showdown-pot-head">
                <strong>${escapeHtml(pot.label)}</strong>
                <span class="tabular">${pot.amount}${selectedSet.size > 1 ? ' · делёж' : ''}</span>
              </div>
              <div class="winner-grid">
                ${pot.eligibleUids
                  .map((eUid) => {
                    const pl = state.players.find((x) => x.uid === eUid);
                    const sel = selectedSet.has(eUid);
                    return `
                    <button
                      class="winner-pill ${sel ? 'selected' : ''}"
                      data-pot-id="${escapeHtml(pot.id)}"
                      data-winner-uid="${escapeHtml(eUid)}"
                    >
                      ${sel ? icon('check', 'icon-sm') : ''}<span>${escapeHtml(pl?.name || 'Игрок')}</span>
                    </button>
                  `;
                  })
                  .join('')}
              </div>
            </div>
          `;
          })
          .join('')}
      </div>
      <div class="dock-row">
        <button id="btn-dock-undo" class="btn btn-secondary" ${ui.room.history.length === 0 || ui.busy ? 'disabled' : ''}>${icon('undo', 'icon-sm')}<span>Отмена</span></button>
        <button id="btn-confirm-showdown" class="btn btn-primary" ${!allPotsSelected || ui.busy ? 'disabled' : ''}>
          ${escapeHtml(confirmLabel)}
        </button>
      </div>
    `;
  }

  // 3. HAND OVER PHASE
  const awards = state.lastHandResult?.awards || [];
  const blockingRebuys = allPenalties.filter((pen) => pen.rebuyAmount > 0);

  return `
    ${
      awards.length > 0
        ? `
      <div class="result-strip">
        ${awards
          .map(
            (a) => `
          <div>
            <strong>${escapeHtml(a.potLabel)}:</strong>
            ${escapeHtml(a.winnerNames.join(', '))} <span class="mono tabular">(+${a.amount})</span>
          </div>
        `
          )
          .join('')}
      </div>
    `
        : ''
    }

    ${
      blockingRebuys.length > 0 && host
        ? `
      <div class="blocking-rebuys">
        <span>Ожидают +${STARTING_CHIPS}:</span>
        ${blockingRebuys
          .map((pen) => {
            const pl = state.players.find((x) => x.uid === pen.uid);
            return `<button class="tag-penalty ${pen.safeMode ? 'safe' : ''}" data-open-penalty="${escapeHtml(pen.uid)}">${escapeHtml(pl?.name || 'Игрок')}</button>`;
          })
          .join('')}
      </div>
    `
        : ''
    }

    ${
      host
        ? `
      <div class="dock-row">
        <button id="btn-dock-undo" class="btn btn-secondary" ${ui.room.history.length === 0 || ui.busy ? 'disabled' : ''}>${icon('undo', 'icon-sm')}<span>Отмена</span></button>
        <button id="btn-next-hand" class="btn btn-primary" ${blockingRebuys.length > 0 || ui.busy ? 'disabled' : ''}>
          Следующая раздача
        </button>
      </div>
    `
        : `
      <div class="waiting-bar">
        <span class="waiting-text">Раздача завершена · Ждём ведущего…</span>
      </div>
    `
    }
  `;
}

function bindTableEvents(state, opts, actingAsProxy) {
  document.getElementById('btn-open-my-penalty')?.addEventListener('click', () => {
    ui.activeModal = { type: 'penalty', targetUid: myUid() };
    renderModal();
  });

  document.querySelectorAll('[data-open-penalty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-open-penalty');
      if (targetUid === myUid() || isHost()) {
        ui.activeModal = { type: 'penalty', targetUid };
        renderModal();
      } else {
        showToast('Карточку подтверждает сам игрок или ведущий');
      }
    });
  });

  document.getElementById('btn-host-proxy-open')?.addEventListener('click', () => {
    ui.hostProxyOpen = true;
    render();
  });
  document.getElementById('btn-host-proxy-close')?.addEventListener('click', () => {
    clearAllInArm();
    ui.hostProxyOpen = false;
    ui.raiseOpen = false;
    render();
  });

  // Betting actions
  document.getElementById('btn-act-fold')?.addEventListener('click', () => handleBetAction('fold', null, actingAsProxy));
  document.getElementById('btn-act-check')?.addEventListener('click', () => handleBetAction('check', null, actingAsProxy));
  document.getElementById('btn-act-call')?.addEventListener('click', () => handleBetAction('call', null, actingAsProxy));

  // 2-tap safe Ва-банк guard prevents accidental thumb shoves
  document.getElementById('btn-act-allin')?.addEventListener('click', () => {
    unlockAudio();
    if (!ui.allInArmed) {
      ui.allInArmed = true;
      if (ui.allInArmTimer) clearTimeout(ui.allInArmTimer);
      ui.allInArmTimer = setTimeout(() => {
        ui.allInArmed = false;
        if (ui.room?.state?.phase === 'betting') render();
      }, 3500);
      render();
      return;
    }
    handleBetAction('all_in', null, actingAsProxy);
  });

  document.getElementById('btn-act-raise')?.addEventListener('click', () => {
    clearAllInArm();
    ui.raiseOpen = !ui.raiseOpen;
    if (ui.raiseOpen) {
      ui.raiseValue = opts.minRaiseTo;
    }
    render();
  });

  const updateRaiseDisplay = (val) => {
    const clamped = Math.max(opts.minRaiseTo, Math.min(opts.maxRaiseTo, Math.floor(val)));
    ui.raiseValue = clamped;
    const range = document.getElementById('input-raise-range');
    const lbl = document.getElementById('raise-value-label');
    const confirmBtn = document.getElementById('btn-raise-confirm');
    if (range) range.value = String(clamped);
    if (lbl) lbl.textContent = String(clamped);
    if (confirmBtn) {
      confirmBtn.textContent = `${state.currentBet === 0 ? 'Поставить' : 'Повысить до'} ${clamped}`;
    }
    document.querySelectorAll('[data-preset]').forEach((presetBtn) => {
      const presetVal = Number(presetBtn.getAttribute('data-preset'));
      presetBtn.classList.toggle('active', presetVal === clamped);
    });
  };

  document.getElementById('input-raise-range')?.addEventListener('input', (e) => {
    updateRaiseDisplay(Number(e.target.value));
  });
  document.getElementById('btn-raise-minus')?.addEventListener('click', () => {
    updateRaiseDisplay(ui.raiseValue - 1);
  });
  document.getElementById('btn-raise-plus')?.addEventListener('click', () => {
    updateRaiseDisplay(ui.raiseValue + 1);
  });
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateRaiseDisplay(Number(btn.getAttribute('data-preset')));
    });
  });
  document.getElementById('btn-raise-cancel')?.addEventListener('click', () => {
    ui.raiseOpen = false;
    render();
  });
  document.getElementById('btn-raise-confirm')?.addEventListener('click', () => {
    handleBetAction('raise', ui.raiseValue, actingAsProxy);
  });

  // Showdown winner selection
  document.querySelectorAll('[data-pot-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const potId = btn.getAttribute('data-pot-id');
      const wUid = btn.getAttribute('data-winner-uid');
      if (!ui.showdownSelection[potId]) {
        ui.showdownSelection[potId] = new Set();
      }
      const set = ui.showdownSelection[potId];
      if (set.has(wUid)) set.delete(wUid);
      else set.add(wUid);
      render();
    });
  });

  document.getElementById('btn-confirm-showdown')?.addEventListener('click', handleConfirmShowdown);
  document.getElementById('btn-next-hand')?.addEventListener('click', () => {
    dispatchCmd('start_hand');
  });
  document.getElementById('btn-dock-undo')?.addEventListener('click', () => {
    dispatchCmd('undo', {}, 'Последний шаг отменён');
  });
}

// ==================== MODALS ====================

function getModalKey(m) {
  if (!m) return null;
  if (typeof m === 'string') return m;
  return `${m.type}:${m.targetUid}`;
}

function closeModal() {
  if (ui.activeModal && typeof ui.activeModal === 'object' && ui.activeModal.type === 'penalty' && ui.room) {
    const pen = ui.room.state.pendingPenalties?.[ui.activeModal.targetUid];
    if (pen) {
      ui.dismissedPenaltyKey = `${ui.activeModal.targetUid}_${ui.room.state.handNumber}_${pen.type}`;
    }
  }
  ui.activeModal = null;
  ui.renderedModalKey = null;
  renderModal();
}

function renderModal() {
  if (!ui.activeModal) {
    modalRootEl.classList.add('hidden');
    modalRootEl.setAttribute('aria-hidden', 'true');
    modalRootEl.innerHTML = '';
    ui.renderedModalKey = null;
    return;
  }

  const nextKey = getModalKey(ui.activeModal);
  const alreadyOpenSame = nextKey === ui.renderedModalKey && modalRootEl.querySelector('.modal-sheet');

  modalRootEl.classList.remove('hidden');
  modalRootEl.setAttribute('aria-hidden', 'false');
  let content = '';

  if (ui.activeModal === 'qr' && ui.room) {
    const url = getInviteUrl(ui.room.code);
    let qrSvg = '';
    try {
      qrSvg = renderQrSvg(url);
    } catch {
      qrSvg = '<p class="qr-fallback">QR-код недоступен для слишком длинной ссылки</p>';
    }
    content = `
      <div class="modal-header">
        <h2>Пригласить за стол</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">${icon('close')}</button>
      </div>
      <div class="qr-frame">${qrSvg}</div>
      <div class="qr-meta">
        <div class="qr-code-text">${escapeHtml(ui.room.code)}</div>
        <p class="qr-url">${escapeHtml(url)}</p>
      </div>
      <button id="btn-modal-copy" class="btn btn-primary btn-full">
        ${icon('copy', 'icon-sm')}
        <span>Скопировать ссылку</span>
      </button>
    `;
  } else if (ui.activeModal === 'log' && ui.room) {
    const logs = ui.room.state.log || [];
    content = `
      <div class="modal-header">
        <h2>История стола</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">${icon('close')}</button>
      </div>
      ${
        logs.length > 0
          ? `<ul class="log-timeline">${logs.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`
          : '<div class="log-empty">Пока нет событий</div>'
      }
    `;
  } else if (ui.activeModal === 'settings' && ui.room) {
    const host = isHost();
    const otherPlayers = ui.room.state.players.filter((p) => p.uid !== myUid());
    const canReorder = host && (ui.room.state.phase === 'lobby' || ui.room.state.phase === 'hand_over');
    const canTransferHost = host && otherPlayers.length > 0 && ui.backend?.mode !== 'p2p';

    content = `
      <div class="modal-header">
        <h2>Настройки стола</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">${icon('close')}</button>
      </div>

      ${
        ui.backend?.mode === 'p2p'
          ? `
        <div class="p2p-status-block">
          <div id="p2p-status-box" class="p2p-status-box">${getP2pStatusHtml()}</div>
          <button id="btn-reconnect-now" type="button" class="btn btn-sm btn-secondary">
            ${icon('refresh', 'icon-sm')}
            <span>Переподключиться</span>
          </button>
        </div>
      `
          : ''
      }

      ${
        canTransferHost
          ? `
        <div class="settings-section">
          <h3>Передать права ведущего</h3>
          ${otherPlayers
            .map(
              (p) => `
            <div class="settings-row">
              <strong>${escapeHtml(p.name)}</strong>
              <button class="btn btn-sm btn-secondary" data-transfer-host="${escapeHtml(p.uid)}" ${ui.busy ? 'disabled' : ''}>Назначить</button>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }

      ${
        canReorder
          ? `
        <div class="settings-section">
          <h3>Рассадка между раздачами</h3>
          ${ui.room.state.players
            .map(
              (p, idx) => `
            <div class="settings-row">
              <span><span class="mono">${idx + 1}.</span> ${escapeHtml(p.name)}</span>
              <div class="seat-controls">
                <button class="mini-btn" data-set-up="${escapeHtml(p.uid)}" ${idx === 0 || ui.busy ? 'disabled' : ''} aria-label="Поднять ${escapeHtml(p.name)} выше">${icon('chevronUp', 'icon-sm')}</button>
                <button class="mini-btn" data-set-down="${escapeHtml(p.uid)}" ${idx === ui.room.state.players.length - 1 || ui.busy ? 'disabled' : ''} aria-label="Опустить ${escapeHtml(p.name)} ниже">${icon('chevronDown', 'icon-sm')}</button>
                ${
                  p.uid !== myUid()
                    ? `<button class="mini-btn danger" data-set-remove="${escapeHtml(p.uid)}" ${ui.busy ? 'disabled' : ''} aria-label="Удалить ${escapeHtml(p.name)}">${icon('close', 'icon-sm')}</button>`
                    : '<span class="mini-btn-spacer" aria-hidden="true"></span>'
                }
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }

      <div class="settings-section">
        <h3>Счётчики вечера</h3>
        ${ui.room.state.players
          .map(
            (p) => `
          <div class="settings-row">
            <span>${escapeHtml(p.name)}</span>
            <div class="evening-metrics tabular">
              <span class="evening-metric"><span class="evening-metric-label">Порции</span> ${p.alcoholPortions || 0}/${ALCOHOL_PORTION_LIMIT}</span>
              <span class="evening-metric"><span class="evening-metric-label">Глотки</span> ${p.sipsCount || 0}</span>
              <span class="evening-metric"><span class="evening-metric-label">Вода/зад.</span> ${(p.waterCount || 0) + (p.daresCount || 0)}</span>
            </div>
          </div>
        `
          )
          .join('')}
      </div>

      <div class="settings-actions">
        ${
          host && ui.backend?.mode === 'p2p'
            ? `
          <button id="btn-close-room-host" class="btn btn-danger btn-full">Закрыть стол для всех</button>
          <button id="btn-leave-room" class="btn btn-ghost btn-full">Свернуть на главную (стол сохранится)</button>
        `
            : '<button id="btn-leave-room" class="btn btn-danger-outline btn-full">Выйти из комнаты</button>'
        }
      </div>
    `;
  } else if (typeof ui.activeModal === 'object' && ui.activeModal.type === 'penalty' && ui.room) {
    const targetUid = ui.activeModal.targetUid;
    const pen = ui.room.state.pendingPenalties?.[targetUid];
    const pl = ui.room.state.players.find((x) => x.uid === targetUid);
    if (!pen || !pl) {
      ui.activeModal = null;
      ui.renderedModalKey = null;
      renderModal();
      return;
    }

    const actingForOther = targetUid !== myUid();
    const filledCount = Math.min(ALCOHOL_PORTION_LIMIT, pl.alcoholPortions || 0);

    content = `
      <div class="modal-header">
        <h2>${escapeHtml(pl.name)}</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">${icon('close')}</button>
      </div>

      <span class="penalty-chip ${pen.safeMode ? 'safe' : ''}">
        ${
          pen.safeMode
            ? `Лимит ${ALCOHOL_PORTION_LIMIT}/${ALCOHOL_PORTION_LIMIT} · Без алкоголя`
            : pen.type === 'portion'
              ? `Порция · затем +${pen.rebuyAmount} фишек`
              : `${SHOWDOWN_LOSS_SIP_THRESHOLD} поражения на вскрытии · Глоток`
        }
      </span>

      <div class="penalty-copy">
        <h3 class="penalty-title">${escapeHtml(pen.title)}</h3>
        <p class="penalty-subtitle">${escapeHtml(pen.subtitle)}</p>
        ${actingForOther ? '<p class="penalty-host-note">Вы подтверждаете карточку как ведущий.</p>' : ''}
      </div>

      <div class="portion-meter">
        <div class="portion-meter-head">
          <span>Счётчик порций (глотки не в счёт)</span>
          <span class="mono tabular">${filledCount} / ${ALCOHOL_PORTION_LIMIT}</span>
        </div>
        <div class="portion-bars">
          ${[0, 1, 2, 3]
            .map(
              (i) =>
                `<div class="portion-bar ${i < filledCount ? (pen.safeMode ? 'safe' : 'filled') : ''}"></div>`
            )
            .join('')}
        </div>
      </div>

      ${
        pen.safeMode
          ? `
        <div class="dare-card">
          <span class="dare-card-label">Задание на выбор</span>
          <p class="dare-text">${escapeHtml(pen.dare || '')}</p>
          <button id="btn-reroll-dare" class="btn btn-sm btn-ghost" ${ui.busy ? 'disabled' : ''}>
            ${icon('refresh', 'icon-sm')}
            <span>Другое задание</span>
          </button>
        </div>

        <div class="penalty-actions">
          <button class="btn btn-safe btn-full" data-pen-choice="water" ${ui.busy ? 'disabled' : ''}>
            ${icon('water', 'icon-sm')}
            <span>Выпил(а) воды${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount})` : ''}</span>
          </button>
          <button class="btn btn-primary btn-full" data-pen-choice="dare" ${ui.busy ? 'disabled' : ''}>
            Выполнил(а) задание${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount})` : ''}
          </button>
          <button class="btn btn-ghost btn-full" data-pen-choice="skip" ${ui.busy ? 'disabled' : ''}>
            Пропустить${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount})` : ''}
          </button>
        </div>
      `
          : `
        <div class="penalty-actions">
          <button class="btn btn-primary btn-full" data-pen-choice="alcohol" ${ui.busy ? 'disabled' : ''}>
            ${pen.type === 'portion' ? `Выпил(а) порцию (+${pen.rebuyAmount})` : 'Сделал(а) глоток'}
          </button>
          <button class="btn btn-call btn-full" data-pen-choice="non_alc" ${ui.busy ? 'disabled' : ''}>
            Безалкогольный вариант${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount})` : ''}
          </button>
          <button class="btn btn-ghost btn-full" data-pen-choice="skip" ${ui.busy ? 'disabled' : ''}>
            Пропустить${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount})` : ''}
          </button>
        </div>
      `
      }
    `;
  }

  // Update existing sheet body in-place when same modal stays open (prevents animation bounce!)
  if (alreadyOpenSame) {
    alreadyOpenSame.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>${content}`;
  } else {
    modalRootEl.innerHTML = `
      <div id="modal-backdrop" class="modal-backdrop">
        <div class="modal-sheet">
          <div class="sheet-handle" aria-hidden="true"></div>
          ${content}
        </div>
      </div>
    `;
    document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') closeModal();
    });
  }

  ui.renderedModalKey = nextKey;

  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('btn-modal-copy')?.addEventListener('click', handleCopyInvite);
  document.getElementById('btn-reconnect-now')?.addEventListener('click', handleReconnectNow);

  document.querySelectorAll('[data-transfer-host]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await dispatchCmd('transfer_host', { newHostUid: btn.getAttribute('data-transfer-host') }, 'Права ведущего переданы');
      closeModal();
    });
  });

  document.querySelectorAll('[data-set-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dispatchCmd('move_seat', { targetUid: btn.getAttribute('data-set-up'), direction: -1 });
    });
  });

  document.querySelectorAll('[data-set-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dispatchCmd('move_seat', { targetUid: btn.getAttribute('data-set-down'), direction: 1 });
    });
  });

  document.querySelectorAll('[data-set-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dispatchCmd('remove_player', { targetUid: btn.getAttribute('data-set-remove') });
    });
  });

  document.getElementById('btn-close-room-host')?.addEventListener('click', () => {
    ui.backend?.closeRoomAsHost();
    clearSessionRoom();
    teardownBackend();
    render();
    showToast('Стол закрыт');
  });

  document.getElementById('btn-leave-room')?.addEventListener('click', () => {
    if (!(isHost() && ui.backend?.mode === 'p2p')) {
      clearSessionRoom();
    }
    teardownBackend();
    render();
  });

  document.getElementById('btn-reroll-dare')?.addEventListener('click', () => {
    dispatchCmd('reroll_dare', { targetUid: ui.activeModal.targetUid });
  });

  document.querySelectorAll('[data-pen-choice]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const choice = btn.getAttribute('data-pen-choice');
      const targetUid = ui.activeModal.targetUid;
      await dispatchCmd('resolve_penalty', { targetUid, choice });
      ui.activeModal = null;
      ui.renderedModalKey = null;
      renderModal();
    });
  });
}

// ==================== BOOTSTRAP ====================

function boot() {
  const session = loadSession();
  if (session?.playerName) {
    ui.playerName = session.playerName;
  }

  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  if (urlRoom) {
    ui.preferredMode = 'p2p';
    ui.homeTab = 'join';
    ui.joinCode = urlRoom.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.activeModal) {
      closeModal();
    }
  });

  // Unlock Web Audio on first user tap (iOS Safari requirement)
  window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });

  render();
}

boot();
