import {
  ALCOHOL_PORTION_LIMIT,
  BIG_BLIND,
  SHOWDOWN_LOSS_SIP_THRESHOLD,
  SMALL_BLIND,
  STARTING_CHIPS,
  STREET_LABELS,
  addPlayerToRoom,
  applyPlayerAction,
  getAvailableActions,
  movePlayerSeat,
  removePlayerFromRoom,
  rerollPenaltyDare,
  resolvePenalty,
  resolveShowdown,
  startNewHand,
  transferHost,
  undoLastAction
} from './engine.js';
import {
  DEFAULT_FIREBASE_CONFIG,
  clearLocalFirebaseConfig,
  getActiveFirebaseConfig,
  hasValidConfig,
  parseFirebaseConfigInput,
  saveLocalFirebaseConfig
} from './firebase-config.js';
import { createBackend } from './storage.js';
import { renderQrSvg } from './qr.js';

const SESSION_KEY = 'poker_babi_session_v1';
const DEMO_NAMES = ['Аня', 'Боря', 'Вика', 'Дима', 'Лена', 'Макс', 'Оля', 'Петя'];

const ui = {
  backend: null,
  forceDemo: false,
  roomCode: null,
  room: null,
  unsubscribe: null,
  busy: false,

  // Home form state
  homeTab: 'join', // 'join' | 'create'
  playerName: '',
  joinCode: '',

  // Table UI transient state
  raiseOpen: false,
  raiseValue: BIG_BLIND,
  showdownSelection: {}, // { [potId]: Set<uid> }
  activeModal: null, // null | 'qr' | 'log' | 'settings' | 'firebase' | { type: 'penalty', targetUid }
  dismissedPenaltyKey: null,
  demoAutoFollow: true,
  lastNotifiedTurnKey: null
};

const appEl = document.getElementById('app');
const modalRootEl = document.getElementById('modal-root');
const toastContainerEl = document.getElementById('toast-container');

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
  toastContainerEl.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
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
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(data) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(data));
  } catch {
    // ignore private browsing quota errors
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

function getMe() {
  if (!ui.room || !myUid()) return null;
  return ui.room.state.players.find((p) => p.uid === myUid()) || null;
}

function initBackend(forceDemo = false) {
  ui.forceDemo = forceDemo;
  ui.backend = createBackend(forceDemo);
}

async function runLocked(fn) {
  if (ui.busy) return;
  ui.busy = true;
  render();
  try {
    await fn();
  } catch (err) {
    console.error(err);
    showToast(err?.message || 'Что-то пошло не так', 'error');
  } finally {
    ui.busy = false;
    render();
  }
}

function leaveLocalSubscription() {
  if (ui.unsubscribe) {
    ui.unsubscribe();
    ui.unsubscribe = null;
  }
  ui.roomCode = null;
  ui.room = null;
  ui.raiseOpen = false;
  ui.showdownSelection = {};
  ui.activeModal = null;
  ui.dismissedPenaltyKey = null;
}

function subscribeToRoom(code) {
  if (ui.unsubscribe) ui.unsubscribe();
  ui.roomCode = code.toUpperCase();
  ui.unsubscribe = ui.backend.subscribeRoom(
    ui.roomCode,
    (room) => {
      if (!room) {
        showToast('Комната закрыта или не найдена', 'error');
        clearSessionRoom();
        leaveLocalSubscription();
        render();
        return;
      }

      const prevPhase = ui.room?.state?.phase;
      const prevHand = ui.room?.state?.handNumber;
      ui.room = room;

      // Demo mode auto-follow active turn so testing on one phone is effortless
      if (
        ui.backend.mode === 'demo' &&
        ui.demoAutoFollow &&
        room.state.phase === 'betting' &&
        room.state.turnUid &&
        room.state.turnUid !== ui.backend.getUid()
      ) {
        ui.backend.setActiveUid(room.state.turnUid);
      }

      // Reset raise drawer & showdown picker on phase/hand transitions
      if (prevPhase !== room.state.phase || prevHand !== room.state.handNumber) {
        ui.raiseOpen = false;
        ui.showdownSelection = {};
      }

      // Haptic ping when it becomes your turn
      if (room.state.phase === 'betting' && room.state.turnUid === myUid()) {
        const turnKey = `${room.state.handNumber}_${room.state.street}_${room.state.currentBet}_${room.updatedAt}`;
        if (ui.lastNotifiedTurnKey !== turnKey) {
          ui.lastNotifiedTurnKey = turnKey;
          vibrate(30);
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
    },
    (err) => {
      console.error('RTDB subscribe error:', err);
      showToast('Ошибка подключения к Firebase. Проверьте правила доступа.', 'error');
    }
  );
}

// ==================== ACTIONS ====================

async function handleCreateRoom() {
  const name = ui.playerName.trim();
  if (!name) {
    showToast('Введите ваше имя', 'error');
    return;
  }
  await runLocked(async () => {
    await ui.backend.init();
    const room = await ui.backend.createRoom(name);
    saveSession({
      playerName: name,
      roomCode: room.code,
      mode: ui.backend.mode
    });
    subscribeToRoom(room.code);
    showToast(`Комната ${room.code} создана`, 'success');
  });
}

async function handleJoinRoom(overrideCode = null) {
  const name = ui.playerName.trim();
  const code = (overrideCode || ui.joinCode || '').trim().toUpperCase();
  if (!name) {
    showToast('Введите ваше имя', 'error');
    return;
  }
  if (code.length < 4) {
    showToast('Введите код комнаты (4 символа)', 'error');
    return;
  }
  await runLocked(async () => {
    await ui.backend.init();
    const existing = await ui.backend.getRoom(code);
    if (!existing) {
      throw new Error(`Комната ${code} не найдена`);
    }
    const uid = ui.backend.getUid();
    const alreadyIn = existing.state.players.some((p) => p.uid === uid);
    if (!alreadyIn) {
      await ui.backend.updateRoom(code, (r) => addPlayerToRoom(r, uid, name));
    }
    saveSession({
      playerName: name,
      roomCode: code,
      mode: ui.backend.mode
    });
    subscribeToRoom(code);
  });
}

async function handleResumeSession() {
  const session = loadSession();
  if (!session?.roomCode) return;
  ui.playerName = session.playerName || ui.playerName;
  if (session.mode === 'demo' && !getActiveFirebaseConfig()) {
    initBackend(true);
  }
  await runLocked(async () => {
    await ui.backend.init();
    const room = await ui.backend.getRoom(session.roomCode);
    if (!room) {
      clearSessionRoom();
      throw new Error(`Комната ${session.roomCode} уже не существует`);
    }
    const uid = ui.backend.getUid();
    const me = room.state.players.find((p) => p.uid === uid);
    if (!me && session.playerName) {
      await ui.backend.updateRoom(session.roomCode, (r) =>
        addPlayerToRoom(r, uid, session.playerName)
      );
    }
    subscribeToRoom(session.roomCode);
  });
}

async function mutateRoom(fn, successMsg = null) {
  if (!ui.roomCode) return;
  await runLocked(async () => {
    await ui.backend.updateRoom(ui.roomCode, fn);
    if (successMsg) showToast(successMsg, 'success');
  });
}

async function handleAddDemoBot() {
  if (ui.backend.mode !== 'demo' || !ui.room) return;
  const existingNames = new Set(ui.room.state.players.map((p) => p.name.toLowerCase()));
  const nextName =
    DEMO_NAMES.find((n) => !existingNames.has(n.toLowerCase())) ||
    `Игрок ${ui.room.state.players.length + 1}`;
  const botUid = 'demo_bot_' + Math.random().toString(36).slice(2, 8);
  await mutateRoom((r) => addPlayerToRoom(r, botUid, nextName), `${nextName} за столом`);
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

async function handleBetAction(action, raiseTo = null) {
  const uid = myUid();
  ui.raiseOpen = false;
  await mutateRoom((r) => applyPlayerAction(r, uid, action, raiseTo));
}

async function handleConfirmShowdown() {
  if (!ui.room) return;
  const winnersByPotId = {};
  for (const pot of ui.room.state.pots) {
    const sel = ui.showdownSelection[pot.id];
    winnersByPotId[pot.id] = sel ? Array.from(sel) : [];
  }
  await mutateRoom((r) => resolveShowdown(r, myUid(), winnersByPotId));
}

// ==================== RENDERING ====================

function render() {
  if (!ui.room) {
    renderHome();
  } else if (ui.room.state.phase === 'lobby') {
    renderLobby();
  } else {
    renderTable();
  }
  renderModal();
}

function renderHome() {
  const activeCfg = getActiveFirebaseConfig();
  const isRepoCfg = hasValidConfig(DEFAULT_FIREBASE_CONFIG);
  const isFirebaseActive = ui.backend?.mode === 'firebase';
  const session = loadSession();
  const canResume =
    session?.roomCode &&
    ((session.mode === 'demo' && !isFirebaseActive) ||
      (session.mode === 'firebase' && isFirebaseActive));

  appEl.innerHTML = `
    <section class="home-view">
      <header class="brand-header">
        <div class="chip-emblem" aria-hidden="true">20</div>
        <div class="brand-title">
          <h1>Фишки для покера</h1>
          <p>Карты настоящие — сайт считает фишки и банки</p>
        </div>
      </header>

      ${
        canResume
          ? `
        <div class="resume-card">
          <div class="resume-info">
            <strong>Вернуться в комнату <span class="mono">${escapeHtml(session.roomCode)}</span></strong>
            <span>Имя: ${escapeHtml(session.playerName || 'Игрок')}</span>
          </div>
          <button id="btn-resume" class="btn btn-sm btn-primary" ${ui.busy ? 'disabled' : ''}>Войти</button>
        </div>
      `
          : ''
      }

      <div class="surface auth-card">
        <div class="segmented" role="tablist">
          <button id="tab-join" role="tab" aria-selected="${ui.homeTab === 'join'}" class="${ui.homeTab === 'join' ? 'active' : ''}">
            Войти по коду
          </button>
          <button id="tab-create" role="tab" aria-selected="${ui.homeTab === 'create'}" class="${ui.homeTab === 'create' ? 'active' : ''}">
            Создать комнату
          </button>
        </div>

        <div class="field">
          <label for="input-name">Ваше имя за столом</label>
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
          ui.homeTab === 'join'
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
          <button id="btn-submit-join" class="btn btn-primary btn-full" ${ui.busy ? 'disabled' : ''}>
            ${ui.busy ? 'Подключаемся…' : 'Войти за стол'}
          </button>
        `
            : `
          <button id="btn-submit-create" class="btn btn-primary btn-full" ${ui.busy ? 'disabled' : ''}>
            ${ui.busy ? 'Создаём комнату…' : 'Создать комнату (вы — ведущий)'}
          </button>
        `
        }
      </div>

      <div class="surface mode-card">
        <div class="mode-row">
          <span class="status-tag ${isFirebaseActive ? 'online' : 'demo'}">
            ${isFirebaseActive ? '● Firebase онлайн' : '● Демо на одном устройстве'}
          </span>
          ${
            activeCfg && !isRepoCfg
              ? `<button id="btn-toggle-mode" class="btn btn-sm btn-ghost">${isFirebaseActive ? 'В демо' : 'В Firebase'}</button>`
              : ''
          }
        </div>
        <p class="mode-desc">
          ${
            isFirebaseActive
              ? 'Синхронизация между телефонами друзей работает через Firebase Realtime Database.'
              : 'Firebase пока не подключён — вы уже можете проверить всю игру в демо-режиме на одном экране или вставить свой конфиг Firebase.'
          }
        </p>
        <div class="mode-actions">
          <button id="btn-open-firebase-modal" class="btn btn-sm btn-secondary">
            ${activeCfg ? 'Настройки Firebase' : 'Подключить Firebase'}
          </button>
        </div>
      </div>

      <div class="surface-inset rules-mini">
        <h2>Правила стола</h2>
        <ul>
          <li>Старт: ${STARTING_CHIPS} фишек, блайнды ${SMALL_BLIND} / ${BIG_BLIND}, круги торговли и побочные банки.</li>
          <li>Фишки кончились — «Выпей одну порцию» (или безалкогольно / пропустить), затем +${STARTING_CHIPS}.</li>
          <li>${SHOWDOWN_LOSS_SIP_THRESHOLD} проигрыша подряд на вскрытии — «Сделай глоток» (пас не считается, победа обнуляет счёт).</li>
          <li>После ${ALCOHOL_PORTION_LIMIT} порций (глотки не в счёт) — только вода или случайное задание.</li>
        </ul>
      </div>
    </section>
  `;

  document.getElementById('tab-join')?.addEventListener('click', () => {
    ui.homeTab = 'join';
    render();
  });
  document.getElementById('tab-create')?.addEventListener('click', () => {
    ui.homeTab = 'create';
    render();
  });
  document.getElementById('input-name')?.addEventListener('input', (e) => {
    ui.playerName = e.target.value;
  });
  document.getElementById('input-code')?.addEventListener('input', (e) => {
    ui.joinCode = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    e.target.value = ui.joinCode;
  });
  document.getElementById('btn-submit-create')?.addEventListener('click', handleCreateRoom);
  document.getElementById('btn-submit-join')?.addEventListener('click', () => handleJoinRoom());
  document.getElementById('btn-resume')?.addEventListener('click', handleResumeSession);
  document.getElementById('btn-open-firebase-modal')?.addEventListener('click', () => {
    ui.activeModal = 'firebase';
    renderModal();
  });
  document.getElementById('btn-toggle-mode')?.addEventListener('click', () => {
    initBackend(!ui.forceDemo);
    render();
  });
}

function renderTopbar(streetText) {
  const undoCount = ui.room?.history?.length || 0;
  return `
    <header class="topbar">
      <div class="topbar-left">
        <button id="btn-room-pill" class="room-pill" title="Код комнаты и QR">
          <span>${escapeHtml(ui.room.code)}</span>
          <span aria-hidden="true">⌁</span>
        </button>
        <span class="street-pill">${escapeHtml(streetText)}</span>
      </div>
      <div class="topbar-actions">
        ${
          isHost() && undoCount > 0
            ? `<button id="btn-top-undo" class="icon-btn" title="Отменить последний шаг" ${ui.busy ? 'disabled' : ''}>
                 ↺
                 <span class="count-dot tabular">${undoCount}</span>
               </button>`
            : ''
        }
        <button id="btn-top-log" class="icon-btn" title="История ходов">☰</button>
        <button id="btn-top-settings" class="icon-btn" title="Настройки стола">⚙</button>
      </div>
    </header>
  `;
}

function renderDemoBar() {
  if (ui.backend?.mode !== 'demo' || !ui.room) return '';
  const players = ui.room.state.players;
  const activeUid = myUid();
  return `
    <div class="demo-bar">
      <div class="demo-bar-top">
        <span>Демо-режим: переключение телефона</span>
        <label>
          <input id="chk-demo-autofollow" type="checkbox" ${ui.demoAutoFollow ? 'checked' : ''} />
          Авто-ход
        </label>
      </div>
      <div class="demo-chips-row">
        ${players
          .map(
            (p) => `
          <button
            class="demo-player-chip ${p.uid === activeUid ? 'active' : ''}"
            data-demo-uid="${escapeHtml(p.uid)}"
          >
            ${escapeHtml(p.name)}${p.isHost ? ' ★' : ''}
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
  document.getElementById('btn-top-undo')?.addEventListener('click', () => {
    mutateRoom((r) => undoLastAction(r, myUid()), 'Последний шаг отменён');
  });
  document.getElementById('btn-top-log')?.addEventListener('click', () => {
    ui.activeModal = 'log';
    renderModal();
  });
  document.getElementById('btn-top-settings')?.addEventListener('click', () => {
    ui.activeModal = 'settings';
    renderModal();
  });
  document.getElementById('chk-demo-autofollow')?.addEventListener('change', (e) => {
    ui.demoAutoFollow = e.target.checked;
  });
  document.querySelectorAll('[data-demo-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-demo-uid');
      ui.demoAutoFollow = false;
      ui.backend.setActiveUid(targetUid);
      render();
    });
  });
}

function renderLobby() {
  const players = ui.room.state.players;
  const host = isHost();
  const canStart = players.length >= 2;

  appEl.innerHTML = `
    ${renderTopbar('Лобби')}
    ${renderDemoBar()}
    <section class="lobby-body">
      <div class="surface invite-card">
        <span class="invite-label">Код комнаты для друзей</span>
        <div class="invite-code-big">${escapeHtml(ui.room.code)}</div>
        <div class="invite-btns">
          <button id="btn-copy-link" class="btn btn-sm btn-secondary">Скопировать ссылку</button>
          <button id="btn-show-qr" class="btn btn-sm btn-secondary">Показать QR-код</button>
        </div>
      </div>

      <div class="surface lobby-players-card">
        <div class="section-head">
          <h2>Игроки за столом (${players.length})</h2>
          <span>${host ? 'Расставьте по кругу ↑↓' : 'По часовой стрелке'}</span>
        </div>

        ${players
          .map(
            (p, idx) => `
          <div class="lobby-seat">
            <div class="lobby-seat-left">
              <div class="seat-num tabular">${idx + 1}</div>
              <div class="seat-name-wrap">
                <strong>${escapeHtml(p.name)}${p.uid === myUid() ? ' (вы)' : ''}</strong>
                <small>${p.isHost ? 'Ведущий • ' : ''}${p.chips} фишек</small>
              </div>
            </div>
            ${
              host
                ? `
              <div class="seat-controls">
                <button class="mini-btn" data-move-up="${escapeHtml(p.uid)}" ${idx === 0 || ui.busy ? 'disabled' : ''} aria-label="Выше">↑</button>
                <button class="mini-btn" data-move-down="${escapeHtml(p.uid)}" ${idx === players.length - 1 || ui.busy ? 'disabled' : ''} aria-label="Ниже">↓</button>
                ${
                  p.uid !== myUid()
                    ? `<button class="mini-btn danger" data-remove-uid="${escapeHtml(p.uid)}" ${ui.busy ? 'disabled' : ''} aria-label="Удалить">×</button>`
                    : `<span class="mini-btn" aria-hidden="true" style="visibility:hidden">×</span>`
                }
              </div>
            `
                : ''
            }
          </div>
        `
          )
          .join('')}

        ${
          ui.backend.mode === 'demo'
            ? `<button id="btn-add-demo-bot" class="btn btn-sm btn-ghost btn-full" ${ui.busy ? 'disabled' : ''}>+ Добавить тестового игрока</button>`
            : ''
        }
      </div>

      ${
        host
          ? `
        <button id="btn-start-game" class="btn btn-primary btn-full" ${!canStart || ui.busy ? 'disabled' : ''}>
          ${canStart ? 'Начать первую раздачу' : 'Нужно минимум 2 игрока'}
        </button>
      `
          : `
        <div class="surface-inset" style="padding: 14px; text-align: center; color: var(--ink-secondary); font-weight: 700;">
          Ждём, пока ведущий запустит первую раздачу…
        </div>
      `
      }
    </section>
  `;

  bindTopbarEvents();
  document.getElementById('btn-copy-link')?.addEventListener('click', handleCopyInvite);
  document.getElementById('btn-show-qr')?.addEventListener('click', () => {
    ui.activeModal = 'qr';
    renderModal();
  });
  document.getElementById('btn-add-demo-bot')?.addEventListener('click', handleAddDemoBot);
  document.getElementById('btn-start-game')?.addEventListener('click', () => {
    mutateRoom((r) => startNewHand(r, myUid()));
  });

  document.querySelectorAll('[data-move-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.getAttribute('data-move-up');
      mutateRoom((r) => movePlayerSeat(r, uid, -1, myUid()));
    });
  });
  document.querySelectorAll('[data-move-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.getAttribute('data-move-down');
      mutateRoom((r) => movePlayerSeat(r, uid, 1, myUid()));
    });
  });
  document.querySelectorAll('[data-remove-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.getAttribute('data-remove-uid');
      mutateRoom((r) => removePlayerFromRoom(r, uid, myUid()));
    });
  });
}

function renderTable() {
  const state = ui.room.state;
  const uid = myUid();
  const isMyTurn = state.phase === 'betting' && state.turnUid === uid;
  const streetLabel =
    state.phase === 'hand_over'
      ? `Раздача #${state.handNumber}`
      : STREET_LABELS[state.street] || 'Раздача';

  const myPenalty = state.pendingPenalties?.[uid] || null;
  const allPenalties = Object.values(state.pendingPenalties || {});

  // Ensure raiseValue stays clamped inside valid range
  const opts = getAvailableActions(state, uid);
  if (opts.canRaise) {
    if (ui.raiseValue < opts.minRaiseTo || ui.raiseValue > opts.maxRaiseTo) {
      ui.raiseValue = opts.minRaiseTo;
    }
  }

  appEl.innerHTML = `
    ${renderTopbar(streetLabel)}
    ${renderDemoBar()}

    <section class="table-body">
      <div class="surface pot-hero">
        <div class="pot-meta">
          <span>Раздача #${state.handNumber}</span>
          <span>•</span>
          <span>Блайнды ${SMALL_BLIND}/${BIG_BLIND}</span>
          ${state.currentBet > 0 ? `<span>•</span><span>Ставка ${state.currentBet}</span>` : ''}
        </div>

        <div class="pot-amount-row">
          <span class="pot-chip-dot" aria-hidden="true"></span>
          <span class="pot-value tabular">${state.potTotal}</span>
          <span class="pot-unit">в банке</span>
        </div>

        ${
          state.pots.length > 1
            ? `
          <div class="sidepots-row">
            ${state.pots
              .map(
                (pot) => `
              <span class="sidepot-pill tabular">${escapeHtml(pot.label)}: ${pot.amount}</span>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }

        <div class="turn-banner ${isMyTurn ? 'my-turn' : ''}">
          ${isMyTurn ? 'Твой ход!' : escapeHtml(state.banner || '')}
        </div>
      </div>

      ${
        myPenalty
          ? `
        <div class="penalty-alert-bar ${myPenalty.safeMode ? 'safe' : ''}">
          <div class="penalty-alert-text">
            <strong>${escapeHtml(myPenalty.title)}</strong>
            <span>${myPenalty.rebuyAmount > 0 ? `Нажми, чтобы получить +${myPenalty.rebuyAmount} фишек` : 'Нажми, чтобы открыть карточку'}</span>
          </div>
          <button id="btn-open-my-penalty" class="btn btn-sm ${myPenalty.safeMode ? 'btn-ice' : 'btn-primary'}">Открыть</button>
        </div>
      `
          : ''
      }

      <div class="seats-list" aria-label="Игроки за столом">
        ${state.players.map((p, idx) => renderPlayerRow(p, idx, state, uid)).join('')}
      </div>
    </section>

    <footer class="action-dock">
      ${renderActionDock(state, opts, allPenalties)}
    </footer>
  `;

  bindTopbarEvents();
  bindTableEvents(state, opts);
}

function renderPlayerRow(p, idx, state, uid) {
  const isTurn = state.phase === 'betting' && state.turnUid === p.uid;
  const isMe = p.uid === uid;
  const isDealer = idx === state.dealerIndex;
  const isSB = p.uid === state.sbUid && state.phase !== 'lobby';
  const isBB = p.uid === state.bbUid && state.phase !== 'lobby';
  const pen = state.pendingPenalties?.[p.uid] || null;
  const initial = (p.name || '?').slice(0, 1).toUpperCase();

  const rowClasses = [
    'player-row',
    isTurn ? 'is-turn' : '',
    p.folded && state.phase !== 'hand_over' ? 'is-folded' : '',
    p.allIn && !p.folded && state.phase !== 'hand_over' ? 'is-allin' : '',
    isMe ? 'is-me' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const safeReached = (p.alcoholPortions || 0) >= ALCOHOL_PORTION_LIMIT;

  return `
    <div class="${rowClasses}">
      <div class="avatar">
        ${escapeHtml(initial)}
        ${isDealer ? '<span class="dealer-dot" title="Дилер">D</span>' : ''}
      </div>

      <div class="player-main">
        <div class="player-name-line">
          <span class="player-name">${escapeHtml(p.name)}${isMe ? ' (вы)' : ''}</span>
          ${isSB ? '<span class="tag tag-sb">МБ</span>' : ''}
          ${isBB ? '<span class="tag tag-bb">ББ</span>' : ''}
          ${p.isHost ? '<span class="tag tag-host">Вед.</span>' : ''}
          ${p.allIn && !p.folded && state.phase !== 'hand_over' ? '<span class="tag tag-allin">Ва-банк</span>' : ''}
          ${p.folded && state.phase !== 'hand_over' ? `<span class="tag tag-fold">${p.inHand ? 'Пас' : 'Ждёт'}</span>` : ''}
          ${
            pen
              ? `<button class="tag tag-penalty" data-open-penalty="${escapeHtml(p.uid)}">${pen.rebuyAmount > 0 ? 'Порция / +20' : 'Глоток'}</button>`
              : ''
          }
        </div>

        <div class="player-sub-line">
          ${p.roundBet > 0 ? `<span class="bet-pill tabular">Ставка ${p.roundBet}</span>` : ''}
          ${
            (p.alcoholPortions || 0) > 0
              ? `<span class="stat-mini tabular ${safeReached ? 'safe' : ''}">${safeReached ? '💧 Вода/задания' : `🥃 ${p.alcoholPortions}/${ALCOHOL_PORTION_LIMIT}`}</span>`
              : ''
          }
          ${
            (p.showdownLossStreak || 0) > 0
              ? `<span class="stat-mini tabular ${p.showdownLossStreak >= 2 ? 'warn' : ''}">Проигрыши: ${p.showdownLossStreak}/${SHOWDOWN_LOSS_SIP_THRESHOLD}</span>`
              : ''
          }
        </div>
      </div>

      <div class="player-stack">
        <span class="stack-num tabular ${p.chips === 0 ? 'zero' : ''}">${p.chips}</span>
        <span class="stack-label">фишек</span>
      </div>
    </div>
  `;
}

function renderActionDock(state, opts, allPenalties) {
  const host = isHost();

  // 1. BETTING PHASE
  if (state.phase === 'betting') {
    if (!opts.isMyTurn) {
      const turnPlayer = state.players.find((p) => p.uid === state.turnUid);
      return `
        <div class="waiting-bar">
          <span class="waiting-text">Ходит ${escapeHtml(turnPlayer?.name || 'игрок')}…</span>
          ${
            host && ui.room.history.length > 0
              ? `<button id="btn-dock-undo" class="btn btn-sm btn-ghost" ${ui.busy ? 'disabled' : ''}>↺ Отменить</button>`
              : ''
          }
        </div>
      `;
    }

    const me = getMe();
    const callLabel = opts.isCallAllIn
      ? `Колл ${opts.callAmount} (Ва-банк)`
      : opts.canCall
        ? `Колл ${opts.callAmount}`
        : 'Колл';

    const raiseBtnLabel = state.currentBet === 0 ? 'Ставка' : 'Повысить';
    const halfPot = Math.max(opts.minRaiseTo, Math.min(opts.maxRaiseTo, me.roundBet + Math.ceil(state.potTotal / 2)));
    const fullPot = Math.max(opts.minRaiseTo, Math.min(opts.maxRaiseTo, me.roundBet + state.potTotal));

    return `
      ${
        ui.raiseOpen && opts.canRaise
          ? `
        <div class="raise-drawer">
          <div class="raise-top">
            <span>${state.currentBet === 0 ? 'Размер ставки' : 'Повысить до'}</span>
            <strong id="raise-value-label" class="tabular">${ui.raiseValue}</strong>
          </div>
          <div class="raise-slider-row">
            <button id="btn-raise-minus" class="stepper-btn" type="button">−</button>
            <input
              id="input-raise-range"
              class="raise-range"
              type="range"
              min="${opts.minRaiseTo}"
              max="${opts.maxRaiseTo}"
              step="1"
              value="${ui.raiseValue}"
            />
            <button id="btn-raise-plus" class="stepper-btn" type="button">+</button>
          </div>
          <div class="raise-presets">
            <button class="preset-btn tabular" data-preset="${opts.minRaiseTo}">Мин (${opts.minRaiseTo})</button>
            <button class="preset-btn tabular" data-preset="${halfPot}">½ (${halfPot})</button>
            <button class="preset-btn tabular" data-preset="${fullPot}">Банк (${fullPot})</button>
            <button class="preset-btn tabular" data-preset="${opts.maxRaiseTo}">Макс (${opts.maxRaiseTo})</button>
          </div>
          <div class="dock-row">
            <button id="btn-raise-cancel" class="btn btn-sm btn-ghost">Отмена</button>
            <button id="btn-raise-confirm" class="btn btn-sm btn-primary tabular" ${ui.busy ? 'disabled' : ''}>
              ${state.currentBet === 0 ? 'Поставить' : 'Повысить до'} ${ui.raiseValue}
            </button>
          </div>
        </div>
      `
          : ''
      }

      <div class="action-grid-top">
        <button id="btn-act-fold" class="btn btn-secondary" ${!opts.canFold || ui.busy ? 'disabled' : ''}>Пас</button>
        <button id="btn-act-check" class="btn btn-emerald" ${!opts.canCheck || ui.busy ? 'disabled' : ''}>Чек</button>
        <button id="btn-act-call" class="btn btn-emerald tabular" ${!opts.canCall || ui.busy ? 'disabled' : ''}>${callLabel}</button>
      </div>
      <div class="action-grid-bottom">
        <button id="btn-act-raise" class="btn btn-primary" ${!opts.canRaise || ui.busy ? 'disabled' : ''}>
          ${raiseBtnLabel}
        </button>
        <button id="btn-act-allin" class="btn btn-danger tabular" ${!opts.canAllIn || ui.busy ? 'disabled' : ''}>
          Ва-банк (${opts.allInAmount})
        </button>
      </div>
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

    return `
      <div class="showdown-panel">
        <p class="showdown-hint">Отметьте победителя для каждого банка (при ничьей выберите нескольких):</p>
        ${state.pots
          .map((pot) => {
            const selectedSet = ui.showdownSelection[pot.id] || new Set();
            return `
            <div class="showdown-pot-block">
              <div class="showdown-pot-head">
                <strong>${escapeHtml(pot.label)}</strong>
                <span class="tabular">${pot.amount} фишек${selectedSet.size > 1 ? ' (делёж)' : ''}</span>
              </div>
              <div class="winner-choices">
                ${pot.eligibleUids
                  .map((eUid) => {
                    const pl = state.players.find((x) => x.uid === eUid);
                    const sel = selectedSet.has(eUid);
                    return `
                    <button
                      class="winner-chip ${sel ? 'selected' : ''}"
                      data-pot-id="${escapeHtml(pot.id)}"
                      data-winner-uid="${escapeHtml(eUid)}"
                    >
                      ${sel ? '✓ ' : ''}${escapeHtml(pl?.name || 'Игрок')}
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
        <button id="btn-dock-undo" class="btn btn-secondary" ${ui.room.history.length === 0 || ui.busy ? 'disabled' : ''}>↺ Отмена</button>
        <button id="btn-confirm-showdown" class="btn btn-primary" ${!allPotsSelected || ui.busy ? 'disabled' : ''}>
          Присудить банк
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
      <div class="result-summary">
        ${awards
          .map(
            (a) => `
          <div>
            <strong>${escapeHtml(a.potLabel)}:</strong>
            ${escapeHtml(a.winnerNames.join(', '))} (+${a.amount})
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
      <div class="showdown-hint">
        Ждём подтверждения +20 фишек:
        ${blockingRebuys
          .map((pen) => {
            const pl = state.players.find((x) => x.uid === pen.uid);
            return `<button class="tag tag-penalty" data-open-penalty="${escapeHtml(pen.uid)}">${escapeHtml(pl?.name || 'Игрок')}</button>`;
          })
          .join(' ')}
      </div>
    `
        : ''
    }

    ${
      host
        ? `
      <div class="dock-row">
        <button id="btn-dock-undo" class="btn btn-secondary" ${ui.room.history.length === 0 || ui.busy ? 'disabled' : ''}>↺ Отменить</button>
        <button id="btn-next-hand" class="btn btn-primary" ${blockingRebuys.length > 0 || ui.busy ? 'disabled' : ''}>
          Следующая раздача
        </button>
      </div>
    `
        : `
      <div class="waiting-bar">
        <span class="waiting-text">Раздача завершена • Ждём ведущего…</span>
      </div>
    `
    }
  `;
}

function bindTableEvents(state, opts) {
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

  // Betting actions
  document.getElementById('btn-act-fold')?.addEventListener('click', () => handleBetAction('fold'));
  document.getElementById('btn-act-check')?.addEventListener('click', () => handleBetAction('check'));
  document.getElementById('btn-act-call')?.addEventListener('click', () => handleBetAction('call'));
  document.getElementById('btn-act-allin')?.addEventListener('click', () => handleBetAction('all_in'));

  document.getElementById('btn-act-raise')?.addEventListener('click', () => {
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
    handleBetAction('raise', ui.raiseValue);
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
    mutateRoom((r) => startNewHand(r, myUid()));
  });
  document.getElementById('btn-dock-undo')?.addEventListener('click', () => {
    mutateRoom((r) => undoLastAction(r, myUid()), 'Последний шаг отменён');
  });
}

// ==================== MODALS ====================

function closeModal() {
  if (ui.activeModal && typeof ui.activeModal === 'object' && ui.activeModal.type === 'penalty' && ui.room) {
    const pen = ui.room.state.pendingPenalties?.[ui.activeModal.targetUid];
    if (pen) {
      ui.dismissedPenaltyKey = `${ui.activeModal.targetUid}_${ui.room.state.handNumber}_${pen.type}`;
    }
  }
  ui.activeModal = null;
  renderModal();
}

function renderModal() {
  if (!ui.activeModal) {
    modalRootEl.classList.add('hidden');
    modalRootEl.innerHTML = '';
    return;
  }

  modalRootEl.classList.remove('hidden');
  let content = '';

  if (ui.activeModal === 'qr' && ui.room) {
    const url = getInviteUrl(ui.room.code);
    let qrSvg = '';
    try {
      qrSvg = renderQrSvg(url);
    } catch {
      qrSvg = '<p style="text-align:center">QR недоступен для слишком длинной ссылки</p>';
    }
    content = `
      <div class="modal-header">
        <h2>Пригласить друзей</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">×</button>
      </div>
      <div class="qr-wrap">${qrSvg}</div>
      <div style="text-align:center">
        <div class="invite-code-big" style="font-size:28px">${escapeHtml(ui.room.code)}</div>
        <p class="mode-desc" style="word-break:break-all;margin-top:6px">${escapeHtml(url)}</p>
      </div>
      <button id="btn-modal-copy" class="btn btn-primary btn-full">Скопировать ссылку</button>
    `;
  } else if (ui.activeModal === 'log' && ui.room) {
    const logs = ui.room.state.log || [];
    content = `
      <div class="modal-header">
        <h2>История стола</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">×</button>
      </div>
      <ul class="log-list">
        ${logs.length > 0 ? logs.map((line) => `<li>${escapeHtml(line)}</li>`).join('') : '<li>Пока нет событий</li>'}
      </ul>
    `;
  } else if (ui.activeModal === 'settings' && ui.room) {
    const host = isHost();
    const otherPlayers = ui.room.state.players.filter((p) => p.uid !== myUid());
    const canReorder = host && (ui.room.state.phase === 'lobby' || ui.room.state.phase === 'hand_over');

    content = `
      <div class="modal-header">
        <h2>Настройки стола</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">×</button>
      </div>

      ${
        host && otherPlayers.length > 0
          ? `
        <div class="settings-group">
          <h3>Передать права ведущего</h3>
          ${otherPlayers
            .map(
              (p) => `
            <div class="host-transfer-row">
              <strong>${escapeHtml(p.name)}</strong>
              <button class="btn btn-sm btn-secondary" data-transfer-host="${escapeHtml(p.uid)}" ${ui.busy ? 'disabled' : ''}>Сделать ведущим</button>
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
        <div class="settings-group">
          <h3>Рассадка между раздачами</h3>
          ${ui.room.state.players
            .map(
              (p, idx) => `
            <div class="host-transfer-row">
              <span>${idx + 1}. ${escapeHtml(p.name)}</span>
              <div class="seat-controls">
                <button class="mini-btn" data-set-up="${escapeHtml(p.uid)}" ${idx === 0 || ui.busy ? 'disabled' : ''}>↑</button>
                <button class="mini-btn" data-set-down="${escapeHtml(p.uid)}" ${idx === ui.room.state.players.length - 1 || ui.busy ? 'disabled' : ''}>↓</button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }

      <div class="settings-group">
        <h3>Счётчики вечера</h3>
        ${ui.room.state.players
          .map(
            (p) => `
          <div class="host-transfer-row">
            <span>${escapeHtml(p.name)}</span>
            <span class="tabular" style="font-size:12.5px;color:var(--ink-secondary)">
              Порции: ${p.alcoholPortions || 0}/${ALCOHOL_PORTION_LIMIT} • Глотки: ${p.sipsCount || 0} • Вода/зад: ${(p.waterCount || 0) + (p.daresCount || 0)}
            </span>
          </div>
        `
          )
          .join('')}
      </div>

      <button id="btn-leave-room" class="btn btn-danger btn-full">Выйти из комнаты</button>
    `;
  } else if (ui.activeModal === 'firebase') {
    const current = getActiveFirebaseConfig();
    const isRepo = hasValidConfig(DEFAULT_FIREBASE_CONFIG);
    content = `
      <div class="modal-header">
        <h2>Подключение Firebase</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">×</button>
      </div>
      <p class="mode-desc">
        Вставьте сюда блок <code>firebaseConfig = { ... }</code> из Firebase Console (Project Settings → Web App).
        Настройка сохранится в браузере, либо вы можете прописать её навсегда в файле <code>js/firebase-config.js</code>.
      </p>
      <div class="field">
        <label for="textarea-firebase-cfg">Конфиг Firebase (JSON или JS-объект)</label>
        <textarea id="textarea-firebase-cfg" class="textarea" placeholder='const firebaseConfig = {\n  apiKey: "...",\n  databaseURL: "https://...-default-rtdb.europe-west1.firebasedatabase.app",\n  ...\n};'>${
          current ? escapeHtml(JSON.stringify(current, null, 2)) : ''
        }</textarea>
      </div>
      <button id="btn-save-firebase" class="btn btn-primary btn-full">Сохранить и включить онлайн</button>
      ${
        current && !isRepo
          ? '<button id="btn-clear-firebase" class="btn btn-ghost btn-full">Сбросить локальный конфиг</button>'
          : ''
      }
    `;
  } else if (typeof ui.activeModal === 'object' && ui.activeModal.type === 'penalty' && ui.room) {
    const targetUid = ui.activeModal.targetUid;
    const pen = ui.room.state.pendingPenalties?.[targetUid];
    const pl = ui.room.state.players.find((x) => x.uid === targetUid);
    if (!pen || !pl) {
      ui.activeModal = null;
      renderModal();
      return;
    }

    const actingForOther = targetUid !== myUid();
    const filledCount = Math.min(ALCOHOL_PORTION_LIMIT, pl.alcoholPortions || 0);

    content = `
      <div class="modal-header">
        <h2>${escapeHtml(pl.name)}</h2>
        <button id="modal-close" class="modal-close" aria-label="Закрыть">×</button>
      </div>

      <span class="penalty-badge ${pen.safeMode ? 'safe' : ''}">
        ${
          pen.safeMode
            ? `Лимит ${ALCOHOL_PORTION_LIMIT}/${ALCOHOL_PORTION_LIMIT} • Без алкоголя`
            : pen.type === 'portion'
              ? `Порция • потом +${pen.rebuyAmount} фишек`
              : '3 проигрыша на вскрытии • Глоток'
        }
      </span>

      <div>
        <h3 style="margin:0 0 6px;font-size:19px;line-height:1.25">${escapeHtml(pen.title)}</h3>
        <p class="mode-desc">${escapeHtml(pen.subtitle)}</p>
        ${actingForOther ? '<p class="mode-desc" style="color:var(--gold-bright);margin-top:6px">Вы подтверждаете карточку как ведущий.</p>' : ''}
      </div>

      <div class="portion-meter">
        <div class="portion-meter-head">
          <span>Счётчик порций (глотки не в счёт)</span>
          <span class="tabular">${filledCount} / ${ALCOHOL_PORTION_LIMIT}</span>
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
        <div class="dare-box">
          <span class="dare-box-label">Задание на выбор</span>
          <p class="dare-text">${escapeHtml(pen.dare || '')}</p>
          <button id="btn-reroll-dare" class="btn btn-sm btn-ghost" ${ui.busy ? 'disabled' : ''}>↻ Другое задание</button>
        </div>

        <div class="penalty-actions">
          <button class="btn btn-ice btn-full" data-pen-choice="water" ${ui.busy ? 'disabled' : ''}>
            Выпил(а) воды${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount} фишек)` : ''}
          </button>
          <button class="btn btn-primary btn-full" data-pen-choice="dare" ${ui.busy ? 'disabled' : ''}>
            Выполнил(а) задание${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount} фишек)` : ''}
          </button>
          <button class="btn btn-ghost btn-full" data-pen-choice="skip" ${ui.busy ? 'disabled' : ''}>
            Пропустить${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount} фишек)` : ''}
          </button>
        </div>
      `
          : `
        <div class="penalty-actions">
          <button class="btn btn-primary btn-full" data-pen-choice="alcohol" ${ui.busy ? 'disabled' : ''}>
            ${pen.type === 'portion' ? `Выпил(а) порцию (+${pen.rebuyAmount} фишек)` : 'Сделал(а) глоток'}
          </button>
          <button class="btn btn-emerald btn-full" data-pen-choice="non_alc" ${ui.busy ? 'disabled' : ''}>
            Безалкогольный вариант${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount} фишек)` : ''}
          </button>
          <button class="btn btn-ghost btn-full" data-pen-choice="skip" ${ui.busy ? 'disabled' : ''}>
            Пропустить${pen.rebuyAmount > 0 ? ` (+${pen.rebuyAmount} фишек)` : ''}
          </button>
        </div>
      `
      }
    `;
  }

  modalRootEl.innerHTML = `
    <div id="modal-backdrop" class="modal-backdrop">
      <div class="modal-sheet">${content}</div>
    </div>
  `;

  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  document.getElementById('btn-modal-copy')?.addEventListener('click', handleCopyInvite);

  document.querySelectorAll('[data-transfer-host]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetUid = btn.getAttribute('data-transfer-host');
      await mutateRoom((r) => transferHost(r, targetUid, myUid()), 'Права ведущего переданы');
      closeModal();
    });
  });

  document.querySelectorAll('[data-set-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-set-up');
      mutateRoom((r) => movePlayerSeat(r, targetUid, -1, myUid()));
    });
  });

  document.querySelectorAll('[data-set-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUid = btn.getAttribute('data-set-down');
      mutateRoom((r) => movePlayerSeat(r, targetUid, 1, myUid()));
    });
  });

  document.getElementById('btn-leave-room')?.addEventListener('click', () => {
    clearSessionRoom();
    leaveLocalSubscription();
    render();
  });

  document.getElementById('btn-save-firebase')?.addEventListener('click', () => {
    const raw = document.getElementById('textarea-firebase-cfg')?.value || '';
    try {
      const parsed = parseFirebaseConfigInput(raw);
      saveLocalFirebaseConfig(parsed);
      initBackend(false);
      closeModal();
      showToast('Firebase подключён! Можно создавать онлайн-комнату.', 'success');
      render();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-clear-firebase')?.addEventListener('click', () => {
    clearLocalFirebaseConfig();
    initBackend(true);
    closeModal();
    showToast('Переключено обратно в демо-режим');
    render();
  });

  document.getElementById('btn-reroll-dare')?.addEventListener('click', () => {
    const targetUid = ui.activeModal.targetUid;
    mutateRoom((r) => rerollPenaltyDare(r, targetUid, myUid()));
  });

  document.querySelectorAll('[data-pen-choice]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const choice = btn.getAttribute('data-pen-choice');
      const targetUid = ui.activeModal.targetUid;
      await mutateRoom((r) => resolvePenalty(r, targetUid, myUid(), choice));
      ui.activeModal = null;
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
    ui.homeTab = 'join';
    ui.joinCode = urlRoom.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }

  initBackend(false);
  render();
}

boot();
