import { getDareByIndex, pickRandomDareIndex } from './dares.js';
import { makeError, formatPotLabel } from './i18n.js';

export const STARTING_CHIPS = 20;
export const SMALL_BLIND = 1;
export const BIG_BLIND = 2;
export const ALCOHOL_PORTION_LIMIT = 4;
export const SHOWDOWN_LOSS_SIP_THRESHOLD = 3;
export const MAX_HISTORY = 10;
export const MAX_LOG = 80;

export const STREETS = ['preflop', 'flop', 'turn', 'river'];

export const STREET_LABELS = {
  preflop: 'Префлоп',
  flop: 'Флоп',
  turn: 'Тёрн',
  river: 'Ривер',
  showdown: 'Вскрытие'
};

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function toArray(value) {
  if (Array.isArray(value)) return value.filter((v) => v !== undefined && v !== null);
  if (value && typeof value === 'object') return Object.values(value).filter((v) => v !== undefined && v !== null);
  return [];
}

function bumpSeq(room) {
  room.stateSeq = (Number(room.stateSeq) || 0) + 1;
}

function safeNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Normalize state loaded from localStorage / Firebase RTDB (which strips empty arrays/objects).
 */
export function normalizeState(raw) {
  if (!raw) return null;
  const state = deepClone(raw);
  state.handNumber = Math.max(0, Math.floor(safeNum(state.handNumber, 0)));
  state.dealerIndex = Math.floor(safeNum(state.dealerIndex, -1));
  state.currentBet = Math.max(0, Math.floor(safeNum(state.currentBet, 0)));
  state.lastRaiseSize = Math.max(BIG_BLIND, Math.floor(safeNum(state.lastRaiseSize, BIG_BLIND)));
  state.lastFullRaiseBet = Math.max(0, Math.floor(safeNum(state.lastFullRaiseBet, 0)));
  state.potTotal = Math.max(0, Math.floor(safeNum(state.potTotal, 0)));
  state.players = toArray(state.players).map((p) => ({
    ...p,
    uid: String(p.uid || ''),
    name: String(p.name || 'Игрок'),
    chips: Math.max(0, Math.floor(safeNum(p.chips, 0))),
    roundBet: Math.max(0, Math.floor(safeNum(p.roundBet, 0))),
    totalBet: Math.max(0, Math.floor(safeNum(p.totalBet, 0))),
    alcoholPortions: Math.max(0, Math.floor(safeNum(p.alcoholPortions, 0))),
    nonAlcCount: Math.max(0, Math.floor(safeNum(p.nonAlcCount, 0))),
    waterCount: Math.max(0, Math.floor(safeNum(p.waterCount, 0))),
    daresCount: Math.max(0, Math.floor(safeNum(p.daresCount, 0))),
    skippedCount: Math.max(0, Math.floor(safeNum(p.skippedCount, 0))),
    sipsCount: Math.max(0, Math.floor(safeNum(p.sipsCount, 0))),
    showdownLossStreak: Math.max(0, Math.floor(safeNum(p.showdownLossStreak, 0))),
    lastActedFullBet: p.lastActedFullBet === undefined || p.lastActedFullBet === null
      ? null
      : Math.max(0, Math.floor(safeNum(p.lastActedFullBet, 0)))
  }));
  state.pots = toArray(state.pots).map((pot, idx) => ({
    ...pot,
    potIndex: typeof pot.potIndex === 'number' ? pot.potIndex : idx,
    amount: Math.max(0, Math.floor(safeNum(pot.amount, 0))),
    eligibleUids: toArray(pot.eligibleUids).map(String)
  }));
  state.deadBets = toArray(state.deadBets)
    .map((d) => ({ uid: String(d?.uid || ''), amount: Math.max(0, Math.floor(safeNum(d?.amount, 0))) }))
    .filter((d) => d.amount > 0);
  state.showdownUncalledReturns = toArray(state.showdownUncalledReturns).map((r) => ({
    uid: String(r?.uid || ''),
    name: String(r?.name || ''),
    amount: Math.max(0, Math.floor(safeNum(r?.amount, 0)))
  }));
  state.showdownUncontestedWins = toArray(state.showdownUncontestedWins).map((w) => ({
    uid: String(w?.uid || ''),
    name: String(w?.name || ''),
    amount: Math.max(0, Math.floor(safeNum(w?.amount, 0)))
  }));
  state.pendingPenalties = state.pendingPenalties || {};
  state.log = toArray(state.log);
  state.boardCardsRevealed = Number.isFinite(Number(state.boardCardsRevealed))
    ? Math.max(0, Math.min(5, Math.floor(Number(state.boardCardsRevealed))))
    : (state.street === 'flop' ? 3 : state.street === 'turn' ? 4 : state.street === 'river' || state.street === 'showdown' ? 5 : 0);
  state.isAllInRunout = Boolean(state.isAllInRunout);
  state.lastHandResult = state.lastHandResult || null;
  if (state.lastHandResult) {
    state.lastHandResult.handNumber = Math.max(0, Math.floor(safeNum(state.lastHandResult.handNumber, state.handNumber)));
    state.lastHandResult.awards = toArray(state.lastHandResult.awards).map((a, idx) => ({
      ...a,
      potIndex: typeof a.potIndex === 'number' ? a.potIndex : idx,
      amount: Math.max(0, Math.floor(safeNum(a.amount, 0))),
      winnerUids: toArray(a.winnerUids).map(String),
      winnerNames: toArray(a.winnerNames).map(String),
      payouts: a.payouts || null
    }));
    state.lastHandResult.uncalledReturns = toArray(state.lastHandResult.uncalledReturns).map((r) => ({
      uid: String(r?.uid || ''),
      name: String(r?.name || ''),
      amount: Math.max(0, Math.floor(safeNum(r?.amount, 0)))
    }));
    state.lastHandResult.uncontestedWins = toArray(state.lastHandResult.uncontestedWins).map((w) => ({
      uid: String(w?.uid || ''),
      name: String(w?.name || ''),
      amount: Math.max(0, Math.floor(safeNum(w?.amount, 0)))
    }));
  }
  return state;
}

export function normalizeRoom(raw) {
  if (!raw) return null;
  const room = deepClone(raw);
  room.playerUids = room.playerUids || {};
  room.stateSeq = Number.isFinite(Number(room.stateSeq)) ? Number(room.stateSeq) : 1;
  room.state = normalizeState(room.state);
  room.history = toArray(room.history).map(normalizeState).filter(Boolean);
  return room;
}

export function createPlayer(uid, name, isHost = false) {
  return {
    uid,
    name: String(name || 'Игрок').trim().slice(0, 20) || 'Игрок',
    chips: STARTING_CHIPS,
    roundBet: 0,
    totalBet: 0,
    folded: false,
    allIn: false,
    actedThisRound: false,
    lastActedFullBet: null,
    inHand: false,
    alcoholPortions: 0,
    nonAlcCount: 0,
    waterCount: 0,
    daresCount: 0,
    skippedCount: 0,
    sipsCount: 0,
    showdownLossStreak: 0,
    isHost: Boolean(isHost)
  };
}

export function createRoomData(code, hostUid, hostName, now = Date.now()) {
  const hostPlayer = createPlayer(hostUid, hostName, true);
  return {
    code,
    hostUid,
    createdAt: now,
    updatedAt: now,
    stateSeq: 1,
    playerUids: { [hostUid]: true },
    history: [],
    state: {
      phase: 'lobby', // 'lobby' | 'deal' | 'betting' | 'showdown' | 'hand_over'
      handNumber: 0,
      street: 'preflop',
      boardCardsRevealed: 0,
      isAllInRunout: false,
      dealerIndex: -1,
      sbUid: null,
      bbUid: null,
      turnUid: null,
      currentBet: 0,
      lastRaiseSize: BIG_BLIND,
      lastFullRaiseBet: 0,
      potTotal: 0,
      pots: [],
      deadBets: [],
      showdownUncalledReturns: [],
      showdownUncontestedWins: [],
      players: [hostPlayer],
      pendingPenalties: {},
      lastHandResult: null,
      banner: 'Ждём друзей в комнате',
      log: [{ k: 'log.room_created', p: { host: hostPlayer.name, code } }]
    }
  };
}

export function pushHistory(room) {
  const history = Array.isArray(room.history) ? room.history.slice() : [];
  history.push(deepClone(room.state));
  while (history.length > MAX_HISTORY) {
    history.shift();
  }
  room.history = history;
}

function appendLog(state, entry) {
  state.log = Array.isArray(state.log) ? state.log : [];
  state.log.unshift(entry);
  if (state.log.length > MAX_LOG) {
    state.log = state.log.slice(0, MAX_LOG);
  }
}

export function syncPlayerUids(room) {
  const map = {};
  for (const p of room.state.players) {
    map[p.uid] = true;
  }
  room.playerUids = map;
}

export function addPlayerToRoom(rawRoom, uid, name, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  const cleanName = String(name || '').trim().slice(0, 20);
  if (!cleanName) throw makeError('EMPTY_NAME', 'Введите имя игрока');

  // Check duplicate name across all OTHER players (even when updating an existing uid)
  const nameTaken = room.state.players.some(
    (p) => p.uid !== uid && p.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (nameTaken) {
    throw makeError('DUPLICATE_NAME', 'Игрок с таким именем уже за столом');
  }

  const existing = room.state.players.find((p) => p.uid === uid);
  if (existing) {
    existing.name = cleanName;
    syncPlayerUids(room);
    bumpSeq(room);
    room.updatedAt = now;
    return room;
  }

  if (room.state.players.length >= 10) {
    throw makeError('ROOM_FULL', 'В комнате максимум 10 игроков');
  }

  const player = createPlayer(uid, cleanName, false);
  // If joining mid-hand, sit out current hand automatically
  if (room.state.phase === 'betting' || room.state.phase === 'deal' || room.state.phase === 'showdown') {
    player.inHand = false;
    player.folded = true;
  }
  room.state.players.push(player);
  syncPlayerUids(room);
  appendLog(room.state, { k: 'log.player_joined', p: { name: player.name } });
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

function renameInState(state, targetUid, cleanName) {
  if (!state) return;
  if (Array.isArray(state.players)) {
    for (const p of state.players) {
      if (p.uid === targetUid) p.name = cleanName;
    }
  }
  const updateListNames = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (item && item.uid === targetUid) item.name = cleanName;
    }
  };
  updateListNames(state.showdownUncalledReturns);
  updateListNames(state.showdownUncontestedWins);
  if (state.lastHandResult) {
    updateListNames(state.lastHandResult.uncalledReturns);
    updateListNames(state.lastHandResult.uncontestedWins);
    if (Array.isArray(state.lastHandResult.awards)) {
      for (const award of state.lastHandResult.awards) {
        if (Array.isArray(award.winnerUids)) {
          award.winnerNames = award.winnerUids.map((id, i) => {
            if (id === targetUid) return cleanName;
            return (award.winnerNames && award.winnerNames[i]) || id;
          });
        }
      }
    }
  }
}

function refreshBanner(state) {
  if (!state) return;
  if (state.phase === 'lobby') {
    state.banner = 'Ждём друзей в комнате';
  } else if (state.phase === 'deal') {
    state.banner = `${STREET_LABELS[state.street] || state.street}`;
  } else if (state.phase === 'betting') {
    const actor = state.players.find((p) => p.uid === state.turnUid);
    state.banner = actor ? `${STREET_LABELS[state.street] || state.street} • Ход: ${actor.name}` : (STREET_LABELS[state.street] || '');
  } else if (state.phase === 'showdown') {
    state.banner = state.isAllInRunout
      ? 'Все в ва-банке — откройте карты и выберите победителя'
      : 'Вскрытие — ведущий отмечает победителя';
  } else if (state.phase === 'hand_over' && state.lastHandResult?.awards?.length) {
    const winners = Array.from(new Set(state.lastHandResult.awards.flatMap((a) => a.winnerNames || []))).join(', ');
    if (winners) state.banner = `Победитель: ${winners}`;
  }
}

/**
 * Rename a player in any phase (self or host).
 * Updates active state and undo history snapshots so Undo never reverts a nickname.
 */
export function renamePlayer(rawRoom, targetUid, newName, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== targetUid && actorUid !== room.hostUid) {
    throw makeError('RENAME_FORBIDDEN', 'Нет прав изменять это имя');
  }
  const target = room.state.players.find((p) => p.uid === targetUid);
  if (!target) {
    throw makeError('PLAYER_NOT_FOUND', 'Игрок не найден');
  }
  const cleanName = String(newName || '').trim().slice(0, 20);
  if (!cleanName) {
    throw makeError('EMPTY_NAME', 'Введите имя игрока');
  }
  const nameTaken = room.state.players.some(
    (p) => p.uid !== targetUid && p.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (nameTaken) {
    throw makeError('DUPLICATE_NAME', 'Игрок с таким именем уже за столом');
  }
  const oldName = target.name;
  if (oldName === cleanName) return room;

  renameInState(room.state, targetUid, cleanName);
  if (Array.isArray(room.history)) {
    for (const snap of room.history) {
      renameInState(snap, targetUid, cleanName);
    }
  }
  refreshBanner(room.state);
  appendLog(room.state, { k: 'log.player_renamed', p: { old: oldName, name: cleanName } });
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

export function removePlayerFromRoom(rawRoom, targetUid, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  const state = room.state;
  const inHandPhase = state.phase === 'betting' || state.phase === 'deal' || state.phase === 'showdown';

  if (inHandPhase && actorUid !== room.hostUid) {
    throw makeError('HOST_ONLY', 'Это может делать только ведущий');
  }
  if (actorUid !== room.hostUid && actorUid !== targetUid) {
    throw makeError('HOST_ONLY', 'Это может делать только ведущий');
  }
  const idx = state.players.findIndex((p) => p.uid === targetUid);
  if (idx === -1) return room;

  if (state.players.length <= 1) {
    throw makeError('LAST_PLAYER', 'Нельзя удалить последнего игрока за столом');
  }

  const removed = state.players[idx];
  const wasTurn = state.turnUid === targetUid;
  const prevDealerIdx = state.dealerIndex;
  const prevDealerUid = prevDealerIdx >= 0 ? state.players[prevDealerIdx]?.uid : null;

  // Preserve any chips the removed player already contributed to the pot
  if (inHandPhase && removed.totalBet > 0) {
    state.deadBets = Array.isArray(state.deadBets) ? state.deadBets : [];
    state.deadBets.push({ uid: removed.uid, amount: removed.totalBet });
  }

  state.players.splice(idx, 1);
  delete state.pendingPenalties[targetUid];

  // Preserve dealer rotation cleanly
  if (prevDealerUid && prevDealerUid !== targetUid) {
    state.dealerIndex = state.players.findIndex((p) => p.uid === prevDealerUid);
  } else if (prevDealerIdx >= 0) {
    // Removed the current dealer: point one seat before where they sat so next advance hits the next player
    const len = state.players.length;
    state.dealerIndex = len > 0 ? ((idx - 1 + len) % len) : -1;
  } else {
    state.dealerIndex = -1;
  }

  if (state.sbUid === targetUid) state.sbUid = null;
  if (state.bbUid === targetUid) state.bbUid = null;

  if (room.hostUid === targetUid && state.players.length > 0) {
    room.hostUid = state.players[0].uid;
    state.players.forEach((p, i) => {
      p.isHost = i === 0;
    });
    if (Array.isArray(room.history)) {
      for (const snap of room.history) {
        if (Array.isArray(snap.players)) {
          snap.players.forEach((p) => { p.isHost = p.uid === room.hostUid; });
        }
      }
    }
    appendLog(state, { k: 'log.new_host', p: { name: state.players[0].name } });
  }

  syncPlayerUids(room);
  appendLog(state, { k: 'log.player_removed', p: { name: removed.name } });

  // Safely reconcile active hand state if player was removed mid-hand
  if (inHandPhase) {
    state.potTotal = getPotTotal(state.players, state.deadBets);
    const contenders = state.players.filter((p) => p.inHand && !p.folded);

    if (contenders.length === 0) {
      state.phase = 'hand_over';
      state.turnUid = null;
      state.pots = [];
      state.potTotal = 0;
      state.deadBets = [];
      state.lastHandResult = null;
    } else if (contenders.length === 1) {
      finishByFold(state, contenders[0]);
    } else if (state.phase === 'betting') {
      const len = state.players.length;
      const lastActorIdx = (idx - 1 + len) % len;
      if (wasTurn) {
        advanceAfterAction(state, lastActorIdx);
      } else {
        // Still check if remaining non-all-in players already finished the round
        const nonFoldedNotAllIn = contenders.filter((p) => !p.allIn);
        const allCovered = nonFoldedNotAllIn.every((p) => p.roundBet === state.currentBet);
        if (nonFoldedNotAllIn.length <= 1 && allCovered) {
          advanceAfterAction(state, lastActorIdx);
        }
      }
    } else if (state.phase === 'showdown') {
      const rebuilt = buildPots(state.players, state.deadBets);
      for (const ret of rebuilt.uncalledReturns) {
        const p = state.players.find((pl) => pl.uid === ret.uid);
        if (p) {
          p.chips += ret.amount;
          p.totalBet = Math.max(0, p.totalBet - ret.amount);
          if (p.chips > 0) p.allIn = false;
          state.showdownUncalledReturns.push({ uid: p.uid, name: p.name, amount: ret.amount });
          appendLog(state, { k: 'log.uncalled_return', p: { name: p.name, amount: ret.amount } });
        }
      }
      for (const win of rebuilt.uncontestedWins) {
        const p = state.players.find((pl) => pl.uid === win.uid);
        if (p) {
          p.chips += win.amount;
          p.showdownLossStreak = 0;
          if (p.chips > 0) p.allIn = false;
          state.showdownUncontestedWins.push({ uid: p.uid, name: p.name, amount: win.amount });
          appendLog(state, { k: 'log.uncontested_win', p: { name: p.name, amount: win.amount } });
        }
      }
      state.pots = rebuilt.pots;
      state.potTotal = rebuilt.pots.reduce((s, pot) => s + pot.amount, 0);
      if (state.pots.length === 0) {
        const awards = state.showdownUncontestedWins.map((w, i) => ({
          potIndex: i,
          potLabel: formatPotLabel(i, 'ru'),
          winnerUids: [w.uid],
          winnerNames: [w.name],
          payouts: { [w.uid]: w.amount },
          amount: w.amount
        }));
        state.phase = 'hand_over';
        state.turnUid = null;
        state.deadBets = [];
        for (const p of state.players) {
          p.roundBet = 0;
          p.totalBet = 0;
          p.actedThisRound = false;
          p.lastActedFullBet = null;
        }
        state.lastHandResult = {
          handNumber: state.handNumber,
          reason: 'showdown',
          awards,
          uncalledReturns: state.showdownUncalledReturns,
          uncontestedWins: state.showdownUncontestedWins
        };
        checkBustPenalties(state);
      }
    } else if (state.phase === 'deal') {
      const nonFoldedNotAllIn = contenders.filter((p) => !p.allIn);
      state.isAllInRunout = nonFoldedNotAllIn.length <= 1;
    }
  }

  refreshBanner(state);
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

export function movePlayerSeat(rawRoom, targetUid, direction, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw makeError('HOST_ONLY', 'Менять рассадку может только ведущий');
  }
  if (room.state.phase !== 'lobby' && room.state.phase !== 'hand_over') {
    throw makeError('SEAT_LOCKED_IN_HAND', 'Рассадку можно менять между раздачами');
  }
  if (direction !== -1 && direction !== 1) {
    throw makeError('INVALID_DIRECTION', 'Некорректное направление перемещения');
  }
  const idx = room.state.players.findIndex((p) => p.uid === targetUid);
  if (idx === -1) return room;
  const newIdx = idx + direction;
  if (newIdx < 0 || newIdx >= room.state.players.length) return room;

  const dealerUid = room.state.dealerIndex >= 0
    ? room.state.players[room.state.dealerIndex]?.uid
    : null;

  const list = room.state.players;
  [list[idx], list[newIdx]] = [list[newIdx], list[idx]];

  if (dealerUid) {
    room.state.dealerIndex = list.findIndex((p) => p.uid === dealerUid);
  }

  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

export function transferHost(rawRoom, newHostUid, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw makeError('HOST_ONLY', 'Передать права может только текущий ведущий');
  }
  if (newHostUid === room.hostUid) {
    throw makeError('ALREADY_HOST', 'Этот игрок уже ведущий');
  }
  const target = room.state.players.find((p) => p.uid === newHostUid);
  if (!target) throw makeError('PLAYER_NOT_FOUND', 'Игрок не найден');

  room.hostUid = newHostUid;
  room.state.players.forEach((p) => {
    p.isHost = p.uid === newHostUid;
  });
  if (Array.isArray(room.history)) {
    for (const snap of room.history) {
      if (Array.isArray(snap.players)) {
        snap.players.forEach((p) => { p.isHost = p.uid === newHostUid; });
      }
    }
  }
  appendLog(room.state, { k: 'log.host_transferred', p: { name: target.name } });
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

function rebindStateUid(state, oldUid, newUid) {
  if (!state) return;
  if (Array.isArray(state.players)) {
    for (const p of state.players) {
      if (p.uid === oldUid) p.uid = newUid;
    }
  }
  if (Array.isArray(state.deadBets)) {
    for (const d of state.deadBets) {
      if (d.uid === oldUid) d.uid = newUid;
    }
  }
  if (state.sbUid === oldUid) state.sbUid = newUid;
  if (state.bbUid === oldUid) state.bbUid = newUid;
  if (state.turnUid === oldUid) state.turnUid = newUid;
  if (Array.isArray(state.pots)) {
    for (const pot of state.pots) {
      if (Array.isArray(pot.eligibleUids)) {
        pot.eligibleUids = pot.eligibleUids.map((id) => (id === oldUid ? newUid : id));
      }
    }
  }
  if (state.pendingPenalties && state.pendingPenalties[oldUid]) {
    const pen = state.pendingPenalties[oldUid];
    pen.uid = newUid;
    state.pendingPenalties[newUid] = pen;
    delete state.pendingPenalties[oldUid];
  }
  if (state.lastHandResult && Array.isArray(state.lastHandResult.awards)) {
    for (const award of state.lastHandResult.awards) {
      if (Array.isArray(award.winnerUids)) {
        award.winnerUids = award.winnerUids.map((id) => (id === oldUid ? newUid : id));
      }
      if (award.payouts && Object.prototype.hasOwnProperty.call(award.payouts, oldUid)) {
        award.payouts[newUid] = award.payouts[oldUid];
        delete award.payouts[oldUid];
      }
    }
  }
}

/**
 * Safely migrate a non-host player's uid (e.g. player switched from Telegram WebView to Safari).
 * Updates active state AND undo history snapshots so Undo stays completely consistent.
 */
export function rebindPlayerUid(rawRoom, oldUid, newUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (!oldUid || !newUid) throw makeError('INVALID_UID', 'Не указан идентификатор игрока');
  if (oldUid === room.hostUid) {
    throw makeError('CANNOT_REBIND_HOST', 'Нельзя перепривязать место ведущего');
  }
  if (oldUid === newUid) return room;

  const target = room.state.players.find((p) => p.uid === oldUid);
  if (!target) throw makeError('PLAYER_NOT_FOUND', 'Игрок не найден');

  const conflict = room.state.players.some((p) => p.uid === newUid);
  if (conflict) {
    throw makeError('UID_TAKEN', 'Этот идентификатор уже занят другим игроком');
  }

  rebindStateUid(room.state, oldUid, newUid);
  if (Array.isArray(room.history)) {
    for (const snap of room.history) {
      rebindStateUid(snap, oldUid, newUid);
    }
  }
  syncPlayerUids(room);
  appendLog(room.state, { k: 'log.player_rebound', p: { name: target.name } });
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

/**
 * Find next player index clockwise matching predicate, starting strictly after startIndex.
 */
function findNextIndex(players, startIndex, predicate) {
  const n = players.length;
  if (n === 0) return -1;
  for (let step = 1; step <= n; step++) {
    const idx = (startIndex + step + n) % n;
    if (predicate(players[idx], idx)) return idx;
  }
  return -1;
}

function getEligibleHandPlayers(players) {
  return players.filter((p) => p.chips > 0);
}

/**
 * Compute side pots, truly uncalled returns (single contributor only),
 * and uncontested dead-money wins (single live player + folded contributors).
 */
export function buildPots(players, deadBets = []) {
  const liveContributors = (players || [])
    .filter((p) => (p.totalBet || 0) > 0)
    .map((p) => ({
      uid: p.uid,
      totalBet: p.totalBet,
      eligible: Boolean(p.inHand && !p.folded)
    }));

  const deadContributors = (deadBets || [])
    .filter((d) => d && (d.amount || 0) > 0)
    .map((d) => ({
      uid: d.uid,
      totalBet: d.amount,
      eligible: false
    }));

  const allContributors = [...liveContributors, ...deadContributors];
  if (allContributors.length === 0) {
    return { pots: [], uncalledReturns: [], uncontestedWins: [] };
  }

  const levels = Array.from(new Set(allContributors.map((c) => c.totalBet))).sort((a, b) => a - b);
  const rawSlices = [];
  let prev = 0;

  for (const lvl of levels) {
    let sliceAmount = 0;
    const contributorsAtLevel = [];
    for (const c of allContributors) {
      if (c.totalBet > prev) {
        sliceAmount += Math.min(c.totalBet, lvl) - prev;
        contributorsAtLevel.push(c);
      }
    }
    const eligibleUids = liveContributors
      .filter((p) => p.eligible && p.totalBet >= lvl)
      .map((p) => p.uid);

    if (sliceAmount > 0) {
      rawSlices.push({
        amount: sliceAmount,
        eligibleUids,
        contributorCount: contributorsAtLevel.length
      });
    }
    prev = lvl;
  }

  // Separate truly uncalled single-contributor slices BEFORE merging, so uncalled chips
  // never get mixed into uncontested dead-money side pots!
  const pots = [];
  const uncalledReturns = [];
  const uncontestedWins = [];
  const merged = [];
  let pendingDeadAmount = 0;

  for (const slice of rawSlices) {
    if (slice.eligibleUids.length === 0) {
      if (merged.length > 0) {
        merged[merged.length - 1].amount += slice.amount;
        merged[merged.length - 1].hasDeadMoney = true;
      } else {
        pendingDeadAmount += slice.amount;
      }
      continue;
    }

    const isUncalled = slice.eligibleUids.length === 1 && slice.contributorCount === 1 && pendingDeadAmount === 0;
    if (isUncalled) {
      const uid = slice.eligibleUids[0];
      const existing = uncalledReturns.find((r) => r.uid === uid);
      if (existing) existing.amount += slice.amount;
      else uncalledReturns.push({ uid, amount: slice.amount });
      continue;
    }

    const totalSliceAmount = slice.amount + pendingDeadAmount;
    const hadPending = pendingDeadAmount > 0;
    pendingDeadAmount = 0;

    const key = slice.eligibleUids.join('|');
    const last = merged[merged.length - 1];
    if (last && last.eligibleUids.join('|') === key) {
      last.amount += totalSliceAmount;
      last.contributorCount = Math.max(last.contributorCount, slice.contributorCount);
      last.hasDeadMoney = last.hasDeadMoney || hadPending || slice.contributorCount > slice.eligibleUids.length;
    } else {
      merged.push({
        amount: totalSliceAmount,
        eligibleUids: slice.eligibleUids,
        contributorCount: slice.contributorCount,
        hasDeadMoney: hadPending || slice.contributorCount > slice.eligibleUids.length
      });
    }
  }

  for (const slice of merged) {
    if (slice.eligibleUids.length === 1) {
      const uid = slice.eligibleUids[0];
      const existing = uncontestedWins.find((w) => w.uid === uid);
      if (existing) existing.amount += slice.amount;
      else uncontestedWins.push({ uid, amount: slice.amount });
    } else {
      const potIndex = pots.length;
      pots.push({
        id: `pot_${potIndex}`,
        potIndex,
        label: potIndex === 0 ? 'Основной банк' : `Побочный банк ${potIndex}`,
        amount: slice.amount,
        eligibleUids: slice.eligibleUids
      });
    }
  }

  return { pots, uncalledReturns, uncontestedWins };
}

export function getPotTotal(players, deadBets = []) {
  const fromPlayers = (players || []).reduce((sum, p) => sum + (p.totalBet || 0), 0);
  const fromDead = (deadBets || []).reduce((sum, d) => sum + (d?.amount || 0), 0);
  return fromPlayers + fromDead;
}

/**
 * Start a new hand (host only).
 */
export function startNewHand(rawRoom, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw makeError('HOST_ONLY', 'Начать раздачу может только ведущий');
  }
  if (room.state.phase === 'betting' || room.state.phase === 'deal' || room.state.phase === 'showdown') {
    throw makeError('HAND_IN_PROGRESS', 'Текущая раздача ещё не завершена');
  }

  // Check for unresolved bust rebuy penalties
  const blockingRebuys = Object.values(room.state.pendingPenalties || {}).filter(
    (pen) => pen && pen.rebuyAmount > 0
  );
  if (blockingRebuys.length > 0) {
    const names = blockingRebuys
      .map((pen) => room.state.players.find((p) => p.uid === pen.uid)?.name || 'Игрок')
      .join(', ');
    throw makeError('BLOCKING_REBUY', `Сначала нужно подтвердить карточку (+${STARTING_CHIPS} фишек): ${names}`, {
      chips: STARTING_CHIPS,
      names
    });
  }

  const eligible = getEligibleHandPlayers(room.state.players);
  if (eligible.length < 2) {
    throw makeError('MIN_PLAYERS', 'Для раздачи нужно минимум 2 игрока с фишками');
  }

  pushHistory(room);

  const state = room.state;
  state.handNumber = (state.handNumber || 0) + 1;
  state.phase = 'betting';
  state.street = 'preflop';
  state.boardCardsRevealed = 0;
  state.isAllInRunout = false;
  state.pots = [];
  state.deadBets = [];
  state.showdownUncalledReturns = [];
  state.showdownUncontestedWins = [];
  state.lastHandResult = null;
  state.lastRaiseSize = BIG_BLIND;

  // Reset per-hand player fields
  for (const p of state.players) {
    p.roundBet = 0;
    p.totalBet = 0;
    p.actedThisRound = false;
    p.lastActedFullBet = null;
    p.allIn = false;
    if (p.chips > 0) {
      p.inHand = true;
      p.folded = false;
    } else {
      p.inHand = false;
      p.folded = true;
    }
  }

  // Advance dealer clockwise to next player inHand
  const startFrom = state.dealerIndex >= 0 ? state.dealerIndex : state.players.length - 1;
  const dealerIdx = findNextIndex(state.players, startFrom, (p) => p.inHand);
  state.dealerIndex = dealerIdx;

  const activeInHandIndices = state.players
    .map((p, i) => (p.inHand ? i : -1))
    .filter((i) => i !== -1);
  const isHeadsUp = activeInHandIndices.length === 2;

  let sbIdx;
  let bbIdx;
  if (isHeadsUp) {
    // Official heads-up rule: Dealer is Small Blind and acts first preflop
    sbIdx = dealerIdx;
    bbIdx = findNextIndex(state.players, dealerIdx, (p) => p.inHand);
  } else {
    sbIdx = findNextIndex(state.players, dealerIdx, (p) => p.inHand);
    bbIdx = findNextIndex(state.players, sbIdx, (p) => p.inHand);
  }

  const sbPlayer = state.players[sbIdx];
  const bbPlayer = state.players[bbIdx];
  state.sbUid = sbPlayer.uid;
  state.bbUid = bbPlayer.uid;

  const sbPosted = postChips(sbPlayer, SMALL_BLIND);
  const bbPosted = postChips(bbPlayer, BIG_BLIND);

  // Cap currentBet by 2nd-highest effective stack (so players never over-call short all-in blinds)
  const inHandTotals = state.players
    .filter((p) => p.inHand)
    .map((p) => p.chips + p.roundBet)
    .sort((a, b) => b - a);
  const secondHighestStack = inHandTotals[1] ?? inHandTotals[0] ?? 0;
  const rawCurrentBet = isHeadsUp ? Math.max(sbPosted, bbPosted) : Math.max(BIG_BLIND, bbPosted);
  const callableCap = Math.max(sbPosted, bbPosted, secondHighestStack);
  // If everyone else is all-in at <= 1, cap strictly at secondHighestStack
  const nonAllInCount = state.players.filter((p) => p.inHand && !p.allIn).length;
  state.currentBet = nonAllInCount <= 1
    ? Math.min(rawCurrentBet, secondHighestStack)
    : Math.min(rawCurrentBet, callableCap);
  state.lastFullRaiseBet = state.currentBet;

  state.potTotal = getPotTotal(state.players, state.deadBets);

  appendLog(state, {
    k: 'log.hand_started',
    p: { n: state.handNumber, sb: sbPlayer.name, sbAmt: sbPosted, bb: bbPlayer.name, bbAmt: bbPosted }
  });

  // First to act preflop: in HU next after bbIdx is sbIdx (dealer); in 3+ it's UTG
  const firstToActIdx = findNextIndex(
    state.players,
    bbIdx,
    (p) => p.inHand && !p.folded && !p.allIn
  );

  const canActPlayers = state.players.filter((p) => p.inHand && !p.folded && !p.allIn);
  const needsAction =
    canActPlayers.length > 1 ||
    (canActPlayers.length === 1 && canActPlayers[0].roundBet < state.currentBet);

  if (!needsAction || firstToActIdx === -1) {
    // Everyone all-in from blinds -> enter stepped all-in runout deal gate!
    state.isAllInRunout = true;
    state.phase = 'deal';
    state.street = 'flop';
    state.turnUid = null;
    refreshBanner(state);
  } else {
    state.turnUid = state.players[firstToActIdx].uid;
    refreshBanner(state);
  }

  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

function postChips(player, requestedAmount) {
  const actual = Math.min(player.chips, Math.max(0, requestedAmount));
  player.chips -= actual;
  player.roundBet += actual;
  player.totalBet += actual;
  if (player.chips === 0) {
    player.allIn = true;
  }
  return actual;
}

/**
 * Host confirms that physical community cards have been flipped on the table.
 * When isAllInRunout is true, host can step Flop -> Turn -> River -> Showdown,
 * or pass { skipToShowdown: true } to jump straight to showdown after laying all 5 cards.
 */
export function confirmDeal(rawRoom, actorUid, options = {}, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  const state = room.state;

  if (actorUid !== room.hostUid) {
    throw makeError('HOST_ONLY', 'Подтверждать открытие карт может только ведущий');
  }
  if (state.phase !== 'deal') {
    throw makeError('NOT_DEAL_PHASE', 'Сейчас не этап открытия карт');
  }

  pushHistory(room);
  const skipToShowdown = Boolean(options && options.skipToShowdown);

  if (state.isAllInRunout) {
    if (skipToShowdown || state.street === 'river') {
      state.boardCardsRevealed = 5;
      appendLog(state, { k: 'log.street_opened', p: { street: 'river', cards: 5 } });
      enterShowdown(state);
    } else if (state.street === 'flop') {
      state.boardCardsRevealed = 3;
      appendLog(state, { k: 'log.street_opened', p: { street: 'flop', cards: 3 } });
      state.street = 'turn';
      state.turnUid = null;
      refreshBanner(state);
    } else if (state.street === 'turn') {
      state.boardCardsRevealed = 4;
      appendLog(state, { k: 'log.street_opened', p: { street: 'turn', cards: 4 } });
      state.street = 'river';
      state.turnUid = null;
      refreshBanner(state);
    } else {
      state.boardCardsRevealed = 5;
      enterShowdown(state);
    }
  } else {
    const cardsCount = state.street === 'flop' ? 3 : state.street === 'turn' ? 4 : 5;
    state.boardCardsRevealed = cardsCount;
    appendLog(state, { k: 'log.street_opened', p: { street: state.street, cards: cardsCount } });

    const firstPostflopIdx = findNextIndex(
      state.players,
      state.dealerIndex,
      (p) => p.inHand && !p.folded && !p.allIn
    );
    if (firstPostflopIdx === -1) {
      state.isAllInRunout = true;
      enterShowdown(state);
    } else {
      state.phase = 'betting';
      state.turnUid = state.players[firstPostflopIdx].uid;
      refreshBanner(state);
    }
  }

  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

/**
 * Compute valid action options for a player right now.
 */
export function getAvailableActions(state, uid) {
  const empty = {
    isMyTurn: false,
    canFold: false,
    canCheck: false,
    isFreeCheck: false,
    canCall: false,
    callAmount: 0,
    isCallAllIn: false,
    canRaise: false,
    canReopen: false,
    minRaiseTo: 0,
    maxRaiseTo: 0,
    canAllIn: false,
    allInAmount: 0,
    allInTotalBet: 0
  };
  if (!state || state.phase !== 'betting' || state.turnUid !== uid) return empty;

  const player = state.players.find((p) => p.uid === uid);
  if (!player || !player.inHand || player.folded || player.allIn) return empty;

  const toCall = Math.max(0, state.currentBet - player.roundBet);
  const maxTotalBet = player.roundBet + player.chips;
  const minRaiseIncrement = Math.max(BIG_BLIND, state.lastRaiseSize || BIG_BLIND);
  const minRaiseTo = state.currentBet === 0 ? BIG_BLIND : state.currentBet + minRaiseIncrement;

  const canCheck = toCall === 0;
  const canCall = toCall > 0 && player.chips > 0;
  const callAmount = Math.min(toCall, player.chips);

  // Cannot raise/shove beyond call if no other contender has chips left to call
  const otherCanBet = state.players.some(
    (p) => p.uid !== uid && p.inHand && !p.folded && !p.allIn
  );
  // Incomplete all-in raises must NOT reopen betting for players who already acted on lastFullRaiseBet
  const alreadyActedOnFull =
    player.actedThisRound &&
    player.lastActedFullBet !== null &&
    player.lastActedFullBet === (state.lastFullRaiseBet || 0);
  const canReopen = !alreadyActedOnFull;

  const canRaise =
    otherCanBet &&
    canReopen &&
    player.chips > toCall &&
    maxTotalBet >= minRaiseTo &&
    maxTotalBet > state.currentBet;

  const canAllIn = otherCanBet && canReopen && player.chips > toCall;

  return {
    isMyTurn: true,
    canFold: true,
    canCheck,
    isFreeCheck: canCheck,
    canCall,
    callAmount,
    isCallAllIn: canCall && player.chips <= toCall,
    canRaise,
    canReopen,
    minRaiseTo: canRaise ? minRaiseTo : maxTotalBet,
    maxRaiseTo: maxTotalBet,
    canAllIn,
    allInAmount: player.chips,
    allInTotalBet: maxTotalBet
  };
}

/**
 * Apply a player's betting action ('fold' | 'check' | 'call' | 'raise' | 'all_in').
 * For 'raise', `raiseTo` is the player's target TOTAL bet on the current street.
 */
export function applyPlayerAction(rawRoom, actorUid, action, raiseTo = null, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  const state = room.state;

  if (state.phase !== 'betting') {
    throw makeError('NOT_BETTING_PHASE', 'Сейчас не идёт круг торговли');
  }
  if (state.turnUid !== actorUid) {
    throw makeError('NOT_YOUR_TURN', 'Сейчас ход другого игрока');
  }

  const playerIdx = state.players.findIndex((p) => p.uid === actorUid);
  const player = state.players[playerIdx];
  const opts = getAvailableActions(state, actorUid);

  if (!opts.isMyTurn) {
    throw makeError('CANNOT_ACT', 'Вы не можете сделать ход');
  }

  pushHistory(room);

  switch (action) {
    case 'fold': {
      player.folded = true;
      player.actedThisRound = true;
      player.lastActedFullBet = state.lastFullRaiseBet || 0;
      appendLog(state, { k: 'log.action_fold', p: { name: player.name } });
      break;
    }

    case 'check': {
      if (!opts.canCheck) throw makeError('CANNOT_CHECK', 'Нельзя сделать чек — нужно уравнять ставку');
      player.actedThisRound = true;
      player.lastActedFullBet = state.lastFullRaiseBet || 0;
      appendLog(state, { k: 'log.action_check', p: { name: player.name } });
      break;
    }

    case 'call': {
      if (!opts.canCall) throw makeError('NOTHING_TO_CALL', 'Нечего уравнивать');
      const paid = postChips(player, opts.callAmount);
      player.actedThisRound = true;
      player.lastActedFullBet = state.lastFullRaiseBet || 0;
      if (player.allIn) {
        appendLog(state, { k: 'log.action_call_allin', p: { name: player.name, amount: paid } });
      } else {
        appendLog(state, { k: 'log.action_call', p: { name: player.name, amount: paid } });
      }
      break;
    }

    case 'raise': {
      if (!opts.canRaise) throw makeError('RAISE_UNAVAILABLE', 'Повышение сейчас недоступно');
      const num = Number(raiseTo);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < opts.minRaiseTo || num > opts.maxRaiseTo) {
        throw makeError('INVALID_RAISE_AMOUNT', `Ставка должна быть от ${opts.minRaiseTo} до ${opts.maxRaiseTo}`, {
          min: opts.minRaiseTo,
          max: opts.maxRaiseTo
        });
      }
      const delta = num - player.roundBet;
      const previousCurrentBet = state.currentBet;
      postChips(player, delta);

      const raiseDiff = player.roundBet - previousCurrentBet;
      if (raiseDiff > 0) {
        state.lastRaiseSize = Math.max(BIG_BLIND, raiseDiff);
        state.currentBet = player.roundBet;
        state.lastFullRaiseBet = player.roundBet;
        for (const other of state.players) {
          if (other.uid !== player.uid && other.inHand && !other.folded && !other.allIn) {
            other.actedThisRound = false;
          }
        }
      }
      player.actedThisRound = true;
      player.lastActedFullBet = state.lastFullRaiseBet || 0;

      if (player.allIn) {
        appendLog(state, { k: 'log.action_allin_raise', p: { name: player.name, amount: player.roundBet } });
      } else if (previousCurrentBet === 0) {
        appendLog(state, { k: 'log.action_bet', p: { name: player.name, amount: player.roundBet } });
      } else {
        appendLog(state, { k: 'log.action_raise', p: { name: player.name, amount: player.roundBet } });
      }
      break;
    }

    case 'all_in': {
      if (!opts.canAllIn) throw makeError('NO_ALLIN_CHIPS', 'Нет фишек для ва-банка');
      const previousCurrentBet = state.currentBet;
      const added = postChips(player, player.chips);
      const newRoundBet = player.roundBet;

      if (newRoundBet > previousCurrentBet) {
        const minRaiseInc = Math.max(BIG_BLIND, state.lastRaiseSize || BIG_BLIND);
        const fullRaiseDiff = newRoundBet - (state.lastFullRaiseBet || 0);
        state.currentBet = newRoundBet;

        if (fullRaiseDiff >= minRaiseInc) {
          // Full raise: reopens betting for everyone active
          state.lastRaiseSize = fullRaiseDiff;
          state.lastFullRaiseBet = newRoundBet;
          for (const other of state.players) {
            if (other.uid !== player.uid && other.inHand && !other.folded && !other.allIn) {
              other.actedThisRound = false;
            }
          }
        }
        // If incomplete all-in raise: do NOT clear other.actedThisRound!
        // Players who already acted at lastFullRaiseBet still get a turn to Call/Fold because roundBet < currentBet,
        // while canReopen evaluates to false so they cannot re-raise.
      }
      player.actedThisRound = true;
      player.lastActedFullBet = state.lastFullRaiseBet || 0;
      appendLog(state, { k: 'log.action_allin', p: { name: player.name, added, total: newRoundBet } });
      break;
    }

    default:
      throw makeError('UNKNOWN_ACTION', `Неизвестное действие: ${action}`, { action });
  }

  state.potTotal = getPotTotal(state.players, state.deadBets);
  advanceAfterAction(state, playerIdx);

  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

function advanceAfterAction(state, lastActorIdx) {
  const contenders = state.players.filter((p) => p.inHand && !p.folded);

  // 1. Everyone else folded -> instant win without showdown
  if (contenders.length === 1) {
    finishByFold(state, contenders[0]);
    return;
  }

  // 2. Check if betting round is complete
  const nonFoldedNotAllIn = contenders.filter((p) => !p.allIn);
  const allCovered = nonFoldedNotAllIn.every((p) => p.roundBet === state.currentBet);
  const roundComplete =
    (nonFoldedNotAllIn.length <= 1 && allCovered) ||
    nonFoldedNotAllIn.every((p) => p.actedThisRound && p.roundBet === state.currentBet);

  if (!roundComplete) {
    const nextIdx = findNextIndex(
      state.players,
      lastActorIdx,
      (p) => p.inHand && !p.folded && !p.allIn && (!p.actedThisRound || p.roundBet < state.currentBet)
    );
    if (nextIdx !== -1) {
      state.turnUid = state.players[nextIdx].uid;
      refreshBanner(state);
      return;
    }
  }

  // 3. Betting round finished -> reset street bets
  for (const p of state.players) {
    p.roundBet = 0;
    p.actedThisRound = false;
    p.lastActedFullBet = null;
  }
  state.currentBet = 0;
  state.lastRaiseSize = BIG_BLIND;
  state.lastFullRaiseBet = 0;

  const allInRunout = nonFoldedNotAllIn.length <= 1;
  state.isAllInRunout = allInRunout;

  // Already on river -> go straight to showdown
  const streetIdx = STREETS.indexOf(state.street);
  if (streetIdx === -1 || streetIdx >= STREETS.length - 1) {
    state.boardCardsRevealed = 5;
    enterShowdown(state);
    return;
  }

  // Pause at the Deal Gate so physical cards hit the table before betting continues
  state.street = STREETS[streetIdx + 1];
  state.phase = 'deal';
  state.turnUid = null;
  refreshBanner(state);
}

function finishByFold(state, winner) {
  const wonAmount = getPotTotal(state.players, state.deadBets);
  winner.chips += wonAmount;
  winner.showdownLossStreak = 0;

  state.phase = 'hand_over';
  state.turnUid = null;
  state.pots = [];
  state.potTotal = 0;
  state.deadBets = [];
  state.isAllInRunout = false;

  for (const p of state.players) {
    p.roundBet = 0;
    p.totalBet = 0;
    p.actedThisRound = false;
    p.lastActedFullBet = null;
  }

  state.lastHandResult = {
    handNumber: state.handNumber,
    reason: 'fold',
    awards: [{
      potIndex: 0,
      potLabel: 'Банк',
      winnerUids: [winner.uid],
      winnerNames: [winner.name],
      payouts: { [winner.uid]: wonAmount },
      amount: wonAmount
    }],
    uncalledReturns: [],
    uncontestedWins: []
  };

  appendLog(state, { k: 'log.fold_win', p: { name: winner.name, amount: wonAmount } });
  refreshBanner(state);
  checkBustPenalties(state);
}

function enterShowdown(state) {
  state.phase = 'showdown';
  state.street = 'showdown';
  state.boardCardsRevealed = 5;
  state.turnUid = null;

  const { pots, uncalledReturns, uncontestedWins } = buildPots(state.players, state.deadBets);
  state.showdownUncalledReturns = [];
  state.showdownUncontestedWins = [];

  // Refund truly uncalled excess bets right away
  for (const ret of uncalledReturns) {
    const p = state.players.find((pl) => pl.uid === ret.uid);
    if (p) {
      p.chips += ret.amount;
      p.totalBet = Math.max(0, p.totalBet - ret.amount);
      if (p.chips > 0) p.allIn = false;
      state.showdownUncalledReturns.push({ uid: p.uid, name: p.name, amount: ret.amount });
      appendLog(state, { k: 'log.uncalled_return', p: { name: p.name, amount: ret.amount } });
    }
  }

  // Credit uncontested side pots containing dead/folded money without distorting totalBet
  for (const win of uncontestedWins) {
    const p = state.players.find((pl) => pl.uid === win.uid);
    if (p) {
      p.chips += win.amount;
      p.showdownLossStreak = 0;
      if (p.chips > 0) p.allIn = false;
      state.showdownUncontestedWins.push({ uid: p.uid, name: p.name, amount: win.amount });
      appendLog(state, { k: 'log.uncontested_win', p: { name: p.name, amount: win.amount } });
    }
  }

  state.pots = pots;
  state.potTotal = pots.reduce((sum, pot) => sum + pot.amount, 0);

  if (pots.length === 0) {
    // Edge case: all remaining money was uncalled/uncontested
    const awards = state.showdownUncontestedWins.map((w, i) => ({
      potIndex: i,
      potLabel: formatPotLabel(i, 'ru'),
      winnerUids: [w.uid],
      winnerNames: [w.name],
      payouts: { [w.uid]: w.amount },
      amount: w.amount
    }));
    state.phase = 'hand_over';
    state.pots = [];
    state.potTotal = 0;
    state.deadBets = [];
    for (const p of state.players) {
      p.roundBet = 0;
      p.totalBet = 0;
      p.actedThisRound = false;
      p.lastActedFullBet = null;
    }
    state.lastHandResult = {
      handNumber: state.handNumber,
      reason: 'showdown',
      awards,
      uncalledReturns: state.showdownUncalledReturns,
      uncontestedWins: state.showdownUncontestedWins
    };
    refreshBanner(state);
    checkBustPenalties(state);
    return;
  }

  refreshBanner(state);
  appendLog(state, { k: 'log.showdown_start', p: { amount: state.potTotal, potsCount: pots.length } });
}

/**
 * Resolve showdown by host selecting winners for every pot.
 * winnersByPotId: { [potId]: [uid1, uid2, ...] }
 */
export function resolveShowdown(rawRoom, actorUid, winnersByPotId, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  const state = room.state;

  if (actorUid !== room.hostUid) {
    throw makeError('HOST_ONLY', 'Отмечать победителя может только ведущий');
  }
  if (state.phase !== 'showdown') {
    throw makeError('NOT_SHOWDOWN', 'Сейчас не этап вскрытия');
  }

  // Validate every pot has at least one eligible winner
  const normalizedSelections = [];
  for (const pot of state.pots) {
    const chosen = Array.isArray(winnersByPotId?.[pot.id]) ? winnersByPotId[pot.id] : [];
    const uniqueValid = Array.from(new Set(chosen)).filter((uid) => pot.eligibleUids.includes(uid));
    if (uniqueValid.length === 0) {
      throw makeError('MISSING_WINNER', `Выберите победителя для: ${pot.label}`, {
        pot: pot.label,
        potIndex: typeof pot.potIndex === 'number' ? pot.potIndex : 0
      });
    }
    normalizedSelections.push(uniqueValid);
  }

  // Enforce cross-pot hand transitivity: if winners of pot i include players eligible for pot j (j > i),
  // those exact players must win pot j as well.
  for (let i = 0; i < state.pots.length; i++) {
    const winnersI = normalizedSelections[i];
    for (let j = i + 1; j < state.pots.length; j++) {
      const potJ = state.pots[j];
      const overlap = winnersI.filter((uid) => potJ.eligibleUids.includes(uid));
      if (overlap.length > 0) {
        const winnersJ = normalizedSelections[j];
        const sameSet =
          overlap.length === winnersJ.length &&
          overlap.every((uid) => winnersJ.includes(uid));
        if (!sameSet) {
          throw makeError('INCONSISTENT_WINNERS', 'Противоречивый выбор победителей между банками');
        }
      }
    }
  }

  pushHistory(room);

  const wonContestedByUid = {};
  for (const uw of state.showdownUncontestedWins || []) {
    wonContestedByUid[uw.uid] = (wonContestedByUid[uw.uid] || 0) + uw.amount;
  }
  const awards = [];

  for (let i = 0; i < state.pots.length; i++) {
    const pot = state.pots[i];
    const uniqueValid = normalizedSelections[i];

    // Order winners clockwise starting left of dealer for official odd-chip distribution
    const orderedWinners = orderClockwiseFromLeftOfDealer(state.players, state.dealerIndex, uniqueValid);
    const share = Math.floor(pot.amount / orderedWinners.length);
    const remainder = pot.amount % orderedWinners.length;

    const winnerNames = [];
    const payouts = {};
    orderedWinners.forEach((uid, idx) => {
      const payout = share + (idx < remainder ? 1 : 0);
      const p = state.players.find((pl) => pl.uid === uid);
      if (p) {
        p.chips += payout;
        wonContestedByUid[uid] = (wonContestedByUid[uid] || 0) + payout;
        winnerNames.push(p.name);
        payouts[uid] = payout;
      }
    });

    awards.push({
      potIndex: typeof pot.potIndex === 'number' ? pot.potIndex : i,
      potLabel: pot.label,
      winnerUids: orderedWinners,
      winnerNames,
      payouts,
      amount: pot.amount
    });

    appendLog(state, {
      k: 'log.pot_awarded',
      p: { potIndex: i, amount: pot.amount, winners: winnerNames.join(', ') }
    });
  }

  // Update showdown loss streaks
  const showdownParticipants = state.players.filter((p) => p.inHand && !p.folded);
  for (const p of showdownParticipants) {
    if ((wonContestedByUid[p.uid] || 0) > 0) {
      p.showdownLossStreak = 0;
    } else {
      p.showdownLossStreak = (p.showdownLossStreak || 0) + 1;
    }
  }

  // Clear betting fields
  for (const p of state.players) {
    p.roundBet = 0;
    p.totalBet = 0;
    p.actedThisRound = false;
    p.lastActedFullBet = null;
  }

  const uncalledReturns = state.showdownUncalledReturns || [];
  const uncontestedWins = state.showdownUncontestedWins || [];

  state.phase = 'hand_over';
  state.pots = [];
  state.potTotal = 0;
  state.deadBets = [];
  state.showdownUncalledReturns = [];
  state.showdownUncontestedWins = [];
  state.isAllInRunout = false;
  state.turnUid = null;

  state.lastHandResult = {
    handNumber: state.handNumber,
    reason: 'showdown',
    awards,
    uncalledReturns,
    uncontestedWins
  };

  refreshBanner(state);
  checkBustPenalties(state);
  checkShowdownSipPenalties(state, showdownParticipants);

  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

function orderClockwiseFromLeftOfDealer(players, dealerIndex, uids) {
  const n = players.length;
  const uidSet = new Set(uids);
  const ordered = [];
  for (let step = 1; step <= n; step++) {
    const idx = (dealerIndex + step + n) % n;
    const uid = players[idx].uid;
    if (uidSet.has(uid)) ordered.push(uid);
  }
  return ordered;
}

function checkBustPenalties(state) {
  for (const p of state.players) {
    const existing = state.pendingPenalties[p.uid];
    // Upgrade an unresolved sip penalty to a bust rebuy penalty so player is NEVER locked at 0 chips!
    if (p.inHand && p.chips === 0 && (!existing || (existing.rebuyAmount || 0) <= 0)) {
      const safeMode = (p.alcoholPortions || 0) >= ALCOHOL_PORTION_LIMIT;
      if ((p.showdownLossStreak || 0) >= SHOWDOWN_LOSS_SIP_THRESHOLD) {
        p.showdownLossStreak = 0;
      }
      const dareIndex = safeMode ? pickRandomDareIndex([]) : null;
      state.pendingPenalties[p.uid] = {
        uid: p.uid,
        type: 'portion',
        rebuyAmount: STARTING_CHIPS,
        safeMode,
        dareIndex,
        recentDareIndices: dareIndex !== null ? [dareIndex] : [],
        dare: dareIndex !== null ? getDareByIndex(dareIndex, 'ru') : null,
        title: safeMode ? 'Фишки кончились — вода или задание' : 'Фишки кончились — выпей одну порцию',
        subtitle: safeMode
          ? `Достигнут лимит ${ALCOHOL_PORTION_LIMIT} порций: только вода или задание, затем +${STARTING_CHIPS} фишек.`
          : `Можно безалкогольный напиток или пропустить. После подтверждения получишь +${STARTING_CHIPS} фишек.`
      };
      appendLog(state, {
        k: safeMode ? 'log.penalty_bust_safe' : 'log.penalty_bust',
        p: { name: p.name, chips: STARTING_CHIPS }
      });
    }
  }
}

function checkShowdownSipPenalties(state, showdownParticipants) {
  for (const p of showdownParticipants) {
    if ((p.showdownLossStreak || 0) >= SHOWDOWN_LOSS_SIP_THRESHOLD) {
      if (state.pendingPenalties[p.uid]) {
        // Keep streak just below threshold so second sip isn't silently lost
        p.showdownLossStreak = SHOWDOWN_LOSS_SIP_THRESHOLD - 1;
        continue;
      }
      p.showdownLossStreak = 0;

      const safeMode = (p.alcoholPortions || 0) >= ALCOHOL_PORTION_LIMIT;
      const dareIndex = safeMode ? pickRandomDareIndex([]) : null;
      state.pendingPenalties[p.uid] = {
        uid: p.uid,
        type: 'sip',
        rebuyAmount: 0,
        safeMode,
        dareIndex,
        recentDareIndices: dareIndex !== null ? [dareIndex] : [],
        dare: dareIndex !== null ? getDareByIndex(dareIndex, 'ru') : null,
        title: safeMode ? '3 проигрыша на вскрытии — вода или задание' : '3 проигрыша подряд — сделай глоток',
        subtitle: safeMode
          ? `Лимит ${ALCOHOL_PORTION_LIMIT} порций достигнут: вместо алкоголя вода или задание (или пропустить).`
          : 'Глоток не идёт в счёт 4 порций. Можно безалкогольно или пропустить.'
      };
      appendLog(state, {
        k: safeMode ? 'log.penalty_sip_safe' : 'log.penalty_sip',
        p: { name: p.name }
      });
    }
  }
}

/**
 * Reroll dare on an active safe-mode penalty (avoids repeating the last 3 dares).
 */
export function rerollPenaltyDare(rawRoom, targetUid, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== targetUid && actorUid !== room.hostUid) {
    throw makeError('PENALTY_FORBIDDEN', 'Нет прав менять задание');
  }
  const pen = room.state.pendingPenalties?.[targetUid];
  if (!pen || !pen.safeMode) return room;

  const recent = Array.isArray(pen.recentDareIndices)
    ? pen.recentDareIndices.slice()
    : (Number.isInteger(pen.dareIndex) ? [pen.dareIndex] : []);
  const nextIndex = pickRandomDareIndex(recent);
  recent.push(nextIndex);
  while (recent.length > 3) recent.shift();

  pen.dareIndex = nextIndex;
  pen.recentDareIndices = recent;
  pen.dare = getDareByIndex(nextIndex, 'ru');
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

/**
 * Resolve a player's pending penalty card.
 * choice:
 *   when !safeMode: 'alcohol' | 'non_alc' | 'skip'
 *   when safeMode:  'water' | 'dare' | 'skip'
 */
export function resolvePenalty(rawRoom, targetUid, actorUid, choice, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== targetUid && actorUid !== room.hostUid) {
    throw makeError('PENALTY_FORBIDDEN', 'Подтвердить карточку может сам игрок или ведущий');
  }

  const pen = room.state.pendingPenalties?.[targetUid];
  if (!pen) return room;

  const player = room.state.players.find((p) => p.uid === targetUid);
  if (!player) {
    delete room.state.pendingPenalties[targetUid];
    return room;
  }

  const allowed = pen.safeMode ? ['water', 'dare', 'skip'] : ['alcohol', 'non_alc', 'skip'];
  if (!allowed.includes(choice)) {
    if (pen.safeMode && (choice === 'alcohol' || choice === 'non_alc')) {
      throw makeError('SAFE_MODE_ONLY', `После ${ALCOHOL_PORTION_LIMIT} порций доступны только вода, задание или пропуск`, {
        limit: ALCOHOL_PORTION_LIMIT
      });
    }
    throw makeError('INVALID_PENALTY_CHOICE', `Недоступный вариант: ${choice}`, { choice });
  }

  // Only push undo snapshot when not mid-hand so non-blocking sip confirmations don't pollute betting undo stack
  const inHand = room.state.phase === 'betting' || room.state.phase === 'deal' || room.state.phase === 'showdown';
  if (!inHand) {
    pushHistory(room);
  }

  if (choice === 'alcohol') {
    if (pen.type === 'portion') {
      player.alcoholPortions = (player.alcoholPortions || 0) + 1;
      appendLog(room.state, {
        k: 'log.pen_alcohol',
        p: { name: player.name, count: player.alcoholPortions, limit: ALCOHOL_PORTION_LIMIT }
      });
    } else {
      player.sipsCount = (player.sipsCount || 0) + 1;
      appendLog(room.state, { k: 'log.pen_sip', p: { name: player.name } });
    }
  } else if (choice === 'non_alc') {
    player.nonAlcCount = (player.nonAlcCount || 0) + 1;
    appendLog(room.state, { k: 'log.pen_non_alc', p: { name: player.name } });
  } else if (choice === 'water') {
    player.waterCount = (player.waterCount || 0) + 1;
    appendLog(room.state, { k: 'log.pen_water', p: { name: player.name } });
  } else if (choice === 'dare') {
    player.daresCount = (player.daresCount || 0) + 1;
    appendLog(room.state, { k: 'log.pen_dare', p: { name: player.name } });
  } else if (choice === 'skip') {
    player.skippedCount = (player.skippedCount || 0) + 1;
    appendLog(room.state, { k: 'log.pen_skip', p: { name: player.name } });
  }

  if (pen.rebuyAmount > 0) {
    player.chips += pen.rebuyAmount;
    appendLog(room.state, { k: 'log.rebuy', p: { name: player.name, amount: pen.rebuyAmount } });
  }

  delete room.state.pendingPenalties[targetUid];
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

/**
 * Undo last state snapshot (host only).
 * Keeps room.hostUid, p.isHost, and room.playerUids strictly synchronized.
 */
export function undoLastAction(rawRoom, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw makeError('HOST_ONLY', 'Отменять действия может только ведущий');
  }
  if (!room.history || room.history.length === 0) {
    throw makeError('NO_UNDO', 'Нет шагов для отмены');
  }

  const previous = room.history.pop();
  room.state = normalizeState(previous);

  // Keep host authority & playerUids strictly consistent
  for (const p of room.state.players) {
    p.isHost = p.uid === room.hostUid;
  }
  syncPlayerUids(room);

  appendLog(room.state, { k: 'log.undo', p: {} });
  bumpSeq(room);
  room.updatedAt = now;
  return room;
}

/**
 * Generate a 4-char friendly room code without ambiguous characters (0/O/1/I/L).
 */
export function generateRoomCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}
