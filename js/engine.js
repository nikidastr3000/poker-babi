import { pickRandomDare } from './dares.js';

export const STARTING_CHIPS = 20;
export const SMALL_BLIND = 1;
export const BIG_BLIND = 2;
export const ALCOHOL_PORTION_LIMIT = 4;
export const SHOWDOWN_LOSS_SIP_THRESHOLD = 3;
export const MAX_HISTORY = 10;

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

/**
 * Normalize state loaded from Firebase RTDB (which strips empty arrays/objects).
 */
export function normalizeState(raw) {
  if (!raw) return null;
  const state = deepClone(raw);
  state.players = Array.isArray(state.players)
    ? state.players.filter(Boolean)
    : Object.values(state.players || {}).filter(Boolean);
  state.pots = Array.isArray(state.pots)
    ? state.pots.filter(Boolean)
    : Object.values(state.pots || {}).filter(Boolean);
  state.pots.forEach((pot) => {
    pot.eligibleUids = Array.isArray(pot.eligibleUids)
      ? pot.eligibleUids.filter(Boolean)
      : Object.values(pot.eligibleUids || {}).filter(Boolean);
  });
  state.pendingPenalties = state.pendingPenalties || {};
  state.log = Array.isArray(state.log)
    ? state.log.filter(Boolean)
    : Object.values(state.log || {}).filter(Boolean);
  state.lastHandResult = state.lastHandResult || null;
  if (state.lastHandResult && state.lastHandResult.awards) {
    state.lastHandResult.awards = Array.isArray(state.lastHandResult.awards)
      ? state.lastHandResult.awards.filter(Boolean)
      : Object.values(state.lastHandResult.awards || {}).filter(Boolean);
  }
  return state;
}

export function normalizeRoom(raw) {
  if (!raw) return null;
  const room = deepClone(raw);
  room.playerUids = room.playerUids || {};
  room.state = normalizeState(room.state);
  room.history = Array.isArray(room.history)
    ? room.history.filter(Boolean).map(normalizeState)
    : Object.values(room.history || {}).filter(Boolean).map(normalizeState);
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
    playerUids: { [hostUid]: true },
    history: [],
    state: {
      phase: 'lobby', // 'lobby' | 'betting' | 'showdown' | 'hand_over'
      handNumber: 0,
      street: 'preflop',
      dealerIndex: -1,
      sbUid: null,
      bbUid: null,
      turnUid: null,
      currentBet: 0,
      lastRaiseSize: BIG_BLIND,
      potTotal: 0,
      pots: [],
      players: [hostPlayer],
      pendingPenalties: {},
      lastHandResult: null,
      banner: 'Ждём друзей в комнате',
      log: [`${hostPlayer.name} создал(а) комнату ${code}`]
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

function appendLog(state, message) {
  state.log = Array.isArray(state.log) ? state.log : [];
  state.log.unshift(message);
  if (state.log.length > 30) {
    state.log = state.log.slice(0, 30);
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
  if (!cleanName) throw new Error('Введите имя игрока');

  const existing = room.state.players.find((p) => p.uid === uid);
  if (existing) {
    existing.name = cleanName;
    room.updatedAt = now;
    return room;
  }

  if (room.state.players.length >= 10) {
    throw new Error('В комнате максимум 10 игроков');
  }

  const nameTaken = room.state.players.some(
    (p) => p.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (nameTaken) {
    throw new Error('Игрок с таким именем уже за столом');
  }

  const player = createPlayer(uid, cleanName, false);
  // If joining mid-hand, sit out current hand automatically
  if (room.state.phase === 'betting' || room.state.phase === 'showdown') {
    player.inHand = false;
    player.folded = true;
  }
  room.state.players.push(player);
  syncPlayerUids(room);
  appendLog(room.state, `${player.name} присоединился(лась) к столу`);
  room.updatedAt = now;
  return room;
}

export function removePlayerFromRoom(rawRoom, targetUid, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (room.state.phase === 'betting' || room.state.phase === 'showdown') {
    throw new Error('Нельзя удалить игрока во время активной раздачи');
  }
  if (actorUid !== room.hostUid && actorUid !== targetUid) {
    throw new Error('Только ведущий может удалить другого игрока');
  }
  const idx = room.state.players.findIndex((p) => p.uid === targetUid);
  if (idx === -1) return room;

  const removed = room.state.players[idx];
  room.state.players.splice(idx, 1);
  delete room.state.pendingPenalties[targetUid];

  if (room.state.players.length > 0 && room.hostUid === targetUid) {
    room.hostUid = room.state.players[0].uid;
    room.state.players.forEach((p, i) => {
      p.isHost = i === 0;
    });
    appendLog(room.state, `${room.state.players[0].name} стал(а) новым ведущим`);
  }

  if (room.state.dealerIndex >= room.state.players.length) {
    room.state.dealerIndex = room.state.players.length - 1;
  }

  syncPlayerUids(room);
  appendLog(room.state, `${removed.name} покинул(а) стол`);
  room.updatedAt = now;
  return room;
}

export function movePlayerSeat(rawRoom, targetUid, direction, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw new Error('Менять рассадку может только ведущий');
  }
  if (room.state.phase !== 'lobby' && room.state.phase !== 'hand_over') {
    throw new Error('Рассадку можно менять между раздачами');
  }
  const idx = room.state.players.findIndex((p) => p.uid === targetUid);
  if (idx === -1) return room;
  const newIdx = idx + direction;
  if (newIdx < 0 || newIdx >= room.state.players.length) return room;

  const list = room.state.players;
  [list[idx], list[newIdx]] = [list[newIdx], list[idx]];
  room.updatedAt = now;
  return room;
}

export function transferHost(rawRoom, newHostUid, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw new Error('Передать права может только текущий ведущий');
  }
  const target = room.state.players.find((p) => p.uid === newHostUid);
  if (!target) throw new Error('Игрок не найден');

  room.hostUid = newHostUid;
  room.state.players.forEach((p) => {
    p.isHost = p.uid === newHostUid;
  });
  appendLog(room.state, `Права ведущего переданы игроку ${target.name}`);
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
    }
  }
}

/**
 * Safely migrate a non-host player's uid (e.g. player switched from Telegram WebView to Safari).
 * Updates active state AND undo history snapshots so Undo stays completely consistent.
 */
export function rebindPlayerUid(rawRoom, oldUid, newUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (!oldUid || !newUid) throw new Error('Не указан идентификатор игрока');
  if (oldUid === room.hostUid) {
    throw new Error('Нельзя перепривязать место ведущего');
  }
  if (oldUid === newUid) return room;

  const target = room.state.players.find((p) => p.uid === oldUid);
  if (!target) throw new Error('Игрок не найден');

  const conflict = room.state.players.some((p) => p.uid === newUid);
  if (conflict) {
    throw new Error('Этот идентификатор уже занят другим игроком');
  }

  rebindStateUid(room.state, oldUid, newUid);
  if (Array.isArray(room.history)) {
    for (const snap of room.history) {
      rebindStateUid(snap, oldUid, newUid);
    }
  }
  syncPlayerUids(room);
  appendLog(room.state, `${target.name} переподключился(лась) к столу`);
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
 * Compute side pots and return any uncalled excess chips cleanly.
 * Returns { pots: [{ id, label, amount, eligibleUids }], uncalledReturns: [{ uid, amount }] }
 */
export function buildPots(players) {
  const contributors = players.filter((p) => p.totalBet > 0);
  if (contributors.length === 0) {
    return { pots: [], uncalledReturns: [] };
  }

  const levels = Array.from(new Set(contributors.map((p) => p.totalBet))).sort((a, b) => a - b);
  const rawSlices = [];
  let prev = 0;

  for (const lvl of levels) {
    let sliceAmount = 0;
    for (const p of contributors) {
      if (p.totalBet > prev) {
        sliceAmount += Math.min(p.totalBet, lvl) - prev;
      }
    }
    const eligibleUids = players
      .filter((p) => p.inHand && !p.folded && p.totalBet >= lvl)
      .map((p) => p.uid);

    if (sliceAmount > 0) {
      rawSlices.push({ amount: sliceAmount, eligibleUids });
    }
    prev = lvl;
  }

  // Merge slices with identical eligible sets (or 0 eligible folded-dead slices into previous)
  const merged = [];
  for (const slice of rawSlices) {
    if (slice.eligibleUids.length === 0) {
      if (merged.length > 0) {
        merged[merged.length - 1].amount += slice.amount;
      }
      continue;
    }
    const key = slice.eligibleUids.join('|');
    const last = merged[merged.length - 1];
    if (last && last.eligibleUids.join('|') === key) {
      last.amount += slice.amount;
    } else {
      merged.push({ amount: slice.amount, eligibleUids: slice.eligibleUids });
    }
  }

  const pots = [];
  const uncalledReturns = [];

  for (const slice of merged) {
    if (slice.eligibleUids.length === 1) {
      const uid = slice.eligibleUids[0];
      const existing = uncalledReturns.find((r) => r.uid === uid);
      if (existing) existing.amount += slice.amount;
      else uncalledReturns.push({ uid, amount: slice.amount });
    } else {
      pots.push({
        id: `pot_${pots.length}`,
        label: pots.length === 0 ? 'Основной банк' : `Побочный банк ${pots.length}`,
        amount: slice.amount,
        eligibleUids: slice.eligibleUids
      });
    }
  }

  return { pots, uncalledReturns };
}

export function getPotTotal(players) {
  return players.reduce((sum, p) => sum + (p.totalBet || 0), 0);
}

/**
 * Start a new hand (host only).
 */
export function startNewHand(rawRoom, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw new Error('Начать раздачу может только ведущий');
  }
  if (room.state.phase === 'betting' || room.state.phase === 'showdown') {
    throw new Error('Текущая раздача ещё не завершена');
  }

  // Check for unresolved bust rebuy penalties
  const blockingRebuys = Object.values(room.state.pendingPenalties || {}).filter(
    (pen) => pen && pen.rebuyAmount > 0
  );
  if (blockingRebuys.length > 0) {
    const names = blockingRebuys
      .map((pen) => room.state.players.find((p) => p.uid === pen.uid)?.name || 'Игрок')
      .join(', ');
    throw new Error(`Сначала нужно подтвердить карточку (+20 фишек): ${names}`);
  }

  const eligible = getEligibleHandPlayers(room.state.players);
  if (eligible.length < 2) {
    throw new Error('Для раздачи нужно минимум 2 игрока с фишками');
  }

  pushHistory(room);

  const state = room.state;
  state.handNumber = (state.handNumber || 0) + 1;
  state.phase = 'betting';
  state.street = 'preflop';
  state.pots = [];
  state.lastHandResult = null;
  state.lastRaiseSize = BIG_BLIND;

  // Reset per-hand player fields
  for (const p of state.players) {
    p.roundBet = 0;
    p.totalBet = 0;
    p.actedThisRound = false;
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

  // Set currentBet for preflop
  state.currentBet = isHeadsUp ? Math.max(sbPosted, bbPosted) : Math.max(BIG_BLIND, bbPosted);
  // If in 3+ player hand BB was short (<2) and everyone else can still call 2, currentBet is 2;
  // unless nobody has chips > max(sbPosted, bbPosted).
  const maxPossibleContribution = Math.max(...state.players.filter((p) => p.inHand).map((p) => p.chips + p.roundBet));
  state.currentBet = Math.min(state.currentBet, maxPossibleContribution);

  state.potTotal = getPotTotal(state.players);

  appendLog(
    state,
    `Раздача #${state.handNumber}: блайнды ${sbPlayer.name} (${sbPosted}) и ${bbPlayer.name} (${bbPosted})`
  );

  // Determine first player to act preflop
  const firstCandidateStart = isHeadsUp ? bbIdx : bbIdx;
  // Wait: in heads-up, next after bbIdx is sbIdx (dealer)! In 3+, next after bbIdx is UTG!
  const firstToActIdx = findNextIndex(
    state.players,
    firstCandidateStart,
    (p) => p.inHand && !p.folded && !p.allIn
  );

  const canActPlayers = state.players.filter((p) => p.inHand && !p.folded && !p.allIn);
  // If everyone is already all-in from blinds (or only 1 player has chips left and already covers currentBet)
  const needsAction =
    canActPlayers.length > 1 ||
    (canActPlayers.length === 1 && canActPlayers[0].roundBet < state.currentBet);

  if (!needsAction || firstToActIdx === -1) {
    enterShowdown(state, 'Все в ва-банке с блайндов — переходим ко вскрытию');
  } else {
    state.turnUid = state.players[firstToActIdx].uid;
    state.banner = `Префлоп • Ход: ${state.players[firstToActIdx].name}`;
  }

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
 * Compute valid action options for a player right now.
 */
export function getAvailableActions(state, uid) {
  if (!state || state.phase !== 'betting' || state.turnUid !== uid) {
    return {
      isMyTurn: false,
      canFold: false,
      canCheck: false,
      canCall: false,
      callAmount: 0,
      canRaise: false,
      minRaiseTo: 0,
      maxRaiseTo: 0,
      canAllIn: false,
      allInAmount: 0,
      allInTotalBet: 0
    };
  }

  const player = state.players.find((p) => p.uid === uid);
  if (!player || !player.inHand || player.folded || player.allIn) {
    return {
      isMyTurn: false,
      canFold: false,
      canCheck: false,
      canCall: false,
      callAmount: 0,
      canRaise: false,
      minRaiseTo: 0,
      maxRaiseTo: 0,
      canAllIn: false,
      allInAmount: 0,
      allInTotalBet: 0
    };
  }

  const toCall = Math.max(0, state.currentBet - player.roundBet);
  const maxTotalBet = player.roundBet + player.chips;
  const minRaiseIncrement = Math.max(BIG_BLIND, state.lastRaiseSize || BIG_BLIND);
  const minRaiseTo = state.currentBet === 0 ? BIG_BLIND : state.currentBet + minRaiseIncrement;

  const canCheck = toCall === 0;
  // Call is meaningful when facing a bet and having chips; if chips <= toCall it's an all-in call
  const canCall = toCall > 0 && player.chips > 0;
  const callAmount = Math.min(toCall, player.chips);

  // Can raise if player has strictly more chips than needed to call AND can reach at least minRaiseTo (strictly less than all-in, or equal to all-in).
  // If player has chips > toCall but maxTotalBet < minRaiseTo, they can still go all-in via "Ва-банк".
  const canRaise = player.chips > toCall && maxTotalBet >= minRaiseTo && maxTotalBet > state.currentBet;
  const canAllIn = player.chips > 0;

  return {
    isMyTurn: true,
    canFold: true,
    canCheck,
    canCall,
    callAmount,
    isCallAllIn: canCall && player.chips <= toCall,
    canRaise,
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
    throw new Error('Сейчас не идёт круг торговли');
  }
  if (state.turnUid !== actorUid) {
    throw new Error('Сейчас ход другого игрока');
  }

  const playerIdx = state.players.findIndex((p) => p.uid === actorUid);
  const player = state.players[playerIdx];
  const opts = getAvailableActions(state, actorUid);

  if (!opts.isMyTurn) {
    throw new Error('Вы не можете сделать ход');
  }

  pushHistory(room);

  switch (action) {
    case 'fold': {
      player.folded = true;
      player.actedThisRound = true;
      appendLog(state, `${player.name}: Пас`);
      break;
    }

    case 'check': {
      if (!opts.canCheck) throw new Error('Нельзя сделать чек — нужно уравнять ставку');
      player.actedThisRound = true;
      appendLog(state, `${player.name}: Чек`);
      break;
    }

    case 'call': {
      if (!opts.canCall) throw new Error('Нечего уравнивать');
      const paid = postChips(player, opts.callAmount);
      player.actedThisRound = true;
      if (player.allIn) {
        appendLog(state, `${player.name}: Колл ${paid} (Ва-банк!)`);
      } else {
        appendLog(state, `${player.name}: Колл ${paid}`);
      }
      break;
    }

    case 'raise': {
      if (!opts.canRaise) throw new Error('Повышение сейчас недоступно');
      const target = Math.floor(Number(raiseTo));
      if (!Number.isFinite(target) || target < opts.minRaiseTo || target > opts.maxRaiseTo) {
        throw new Error(`Ставка должна быть от ${opts.minRaiseTo} до ${opts.maxRaiseTo}`);
      }
      const delta = target - player.roundBet;
      const previousCurrentBet = state.currentBet;
      postChips(player, delta);

      const raiseDiff = player.roundBet - previousCurrentBet;
      if (raiseDiff > 0) {
        state.lastRaiseSize = Math.max(BIG_BLIND, raiseDiff);
        state.currentBet = player.roundBet;
        // Everyone else still active and not all-in must act again
        for (const other of state.players) {
          if (other.uid !== player.uid && other.inHand && !other.folded && !other.allIn) {
            other.actedThisRound = false;
          }
        }
      }
      player.actedThisRound = true;

      if (player.allIn) {
        appendLog(state, `${player.name}: Ва-банк до ${player.roundBet}!`);
      } else if (previousCurrentBet === 0) {
        appendLog(state, `${player.name}: Ставка ${player.roundBet}`);
      } else {
        appendLog(state, `${player.name}: Повысил(а) до ${player.roundBet}`);
      }
      break;
    }

    case 'all_in': {
      if (!opts.canAllIn) throw new Error('Нет фишек для ва-банка');
      const previousCurrentBet = state.currentBet;
      const added = postChips(player, player.chips);
      const newRoundBet = player.roundBet;

      if (newRoundBet > previousCurrentBet) {
        const raiseDiff = newRoundBet - previousCurrentBet;
        if (raiseDiff >= Math.max(BIG_BLIND, state.lastRaiseSize || BIG_BLIND)) {
          state.lastRaiseSize = raiseDiff;
        }
        state.currentBet = newRoundBet;
        for (const other of state.players) {
          if (other.uid !== player.uid && other.inHand && !other.folded && !other.allIn) {
            other.actedThisRound = false;
          }
        }
      }
      player.actedThisRound = true;
      appendLog(state, `${player.name}: Ва-банк! (+${added}, всего ${newRoundBet})`);
      break;
    }

    default:
      throw new Error(`Неизвестное действие: ${action}`);
  }

  state.potTotal = getPotTotal(state.players);
  advanceAfterAction(state, playerIdx);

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
  const roundComplete = nonFoldedNotAllIn.every(
    (p) => p.actedThisRound && p.roundBet === state.currentBet
  );

  if (!roundComplete) {
    const nextIdx = findNextIndex(
      state.players,
      lastActorIdx,
      (p) => p.inHand && !p.folded && !p.allIn
    );
    if (nextIdx !== -1) {
      state.turnUid = state.players[nextIdx].uid;
      state.banner = `${STREET_LABELS[state.street]} • Ход: ${state.players[nextIdx].name}`;
      return;
    }
  }

  // 3. Betting round finished -> reset street bets and advance street or go to showdown
  for (const p of state.players) {
    p.roundBet = 0;
    p.actedThisRound = false;
  }
  state.currentBet = 0;
  state.lastRaiseSize = BIG_BLIND;

  // If 1 or fewer contenders still have chips, no more betting is possible -> showdown!
  if (nonFoldedNotAllIn.length <= 1) {
    enterShowdown(state, 'Все в ва-банке — откройте карты и выберите победителя');
    return;
  }

  const streetIdx = STREETS.indexOf(state.street);
  if (streetIdx === -1 || streetIdx >= STREETS.length - 1) {
    enterShowdown(state, 'Вскрытие — ведущий отмечает победителя');
    return;
  }

  // Advance to next street (flop, turn, river)
  state.street = STREETS[streetIdx + 1];

  // Postflop first actor: first active non-all-in player left of Dealer
  // (Works for BOTH 3+ players AND heads-up! Because in heads-up Dealer = SB, so left of Dealer is BB!)
  const firstPostflopIdx = findNextIndex(
    state.players,
    state.dealerIndex,
    (p) => p.inHand && !p.folded && !p.allIn
  );

  if (firstPostflopIdx === -1) {
    enterShowdown(state, 'Вскрытие — ведущий отмечает победителя');
    return;
  }

  state.turnUid = state.players[firstPostflopIdx].uid;
  const label = STREET_LABELS[state.street];
  state.banner = `${label} • Ход: ${state.players[firstPostflopIdx].name}`;
  appendLog(state, `— ${label} —`);
}

function finishByFold(state, winner) {
  const wonAmount = getPotTotal(state.players);
  winner.chips += wonAmount;
  // Victory resets showdown loss streak ("победа обнуляет счёт")
  // Folded players keep their streak unchanged ("пас не считается")
  winner.showdownLossStreak = 0;

  state.phase = 'hand_over';
  state.turnUid = null;
  state.pots = [];
  state.potTotal = 0;

  for (const p of state.players) {
    p.roundBet = 0;
    p.totalBet = 0;
    p.actedThisRound = false;
  }

  state.lastHandResult = {
    handNumber: state.handNumber,
    reason: 'fold',
    awards: [{ potLabel: 'Банк', winnerUids: [winner.uid], winnerNames: [winner.name], amount: wonAmount }],
    uncalledReturns: []
  };

  appendLog(state, `${winner.name} забирает банк ${wonAmount} (все сбросили)`);
  state.banner = `${winner.name} выиграл(а) ${wonAmount} фишек`;

  // Check if anyone ended at 0 chips (unlikely on fold unless short blind folded? No, allIn can't fold,
  // still run bust check defensively)
  checkBustPenalties(state);
}

function enterShowdown(state, bannerText) {
  state.phase = 'showdown';
  state.street = 'showdown';
  state.turnUid = null;

  const { pots, uncalledReturns } = buildPots(state.players);

  // Immediately refund any uncalled excess bet back to its owner
  for (const ret of uncalledReturns) {
    const p = state.players.find((pl) => pl.uid === ret.uid);
    if (p) {
      p.chips += ret.amount;
      p.totalBet -= ret.amount;
      appendLog(state, `Возврат неуравненной ставки: ${p.name} +${ret.amount}`);
    }
  }

  state.pots = pots;
  state.potTotal = pots.reduce((sum, pot) => sum + pot.amount, 0);
  state.banner = bannerText;
  appendLog(state, `Вскрытие! Банк: ${state.potTotal} (${pots.length > 1 ? `${pots.length} банков` : 'основной банк'})`);
}

/**
 * Resolve showdown by host selecting winners for every pot.
 * winnersByPotId: { [potId]: [uid1, uid2, ...] }
 */
export function resolveShowdown(rawRoom, actorUid, winnersByPotId, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  const state = room.state;

  if (actorUid !== room.hostUid) {
    throw new Error('Отмечать победителя может только ведущий');
  }
  if (state.phase !== 'showdown') {
    throw new Error('Сейчас не этап вскрытия');
  }

  // Validate all pots have valid winners before mutating
  for (const pot of state.pots) {
    const chosen = Array.isArray(winnersByPotId?.[pot.id]) ? winnersByPotId[pot.id] : [];
    const uniqueValid = Array.from(new Set(chosen)).filter((uid) => pot.eligibleUids.includes(uid));
    if (uniqueValid.length === 0) {
      throw new Error(`Выберите победителя для: ${pot.label}`);
    }
  }

  pushHistory(room);

  const wonContestedByUid = {};
  const awards = [];

  for (const pot of state.pots) {
    const uniqueValid = Array.from(new Set(winnersByPotId[pot.id])).filter((uid) =>
      pot.eligibleUids.includes(uid)
    );

    // Order winners clockwise starting left of dealer for official odd-chip distribution
    const orderedWinners = orderClockwiseFromLeftOfDealer(state.players, state.dealerIndex, uniqueValid);
    const share = Math.floor(pot.amount / orderedWinners.length);
    const remainder = pot.amount % orderedWinners.length;

    const winnerNames = [];
    orderedWinners.forEach((uid, idx) => {
      const payout = share + (idx < remainder ? 1 : 0);
      const p = state.players.find((pl) => pl.uid === uid);
      if (p) {
        p.chips += payout;
        wonContestedByUid[uid] = (wonContestedByUid[uid] || 0) + payout;
        winnerNames.push(p.name);
      }
    });

    awards.push({
      potLabel: pot.label,
      winnerUids: orderedWinners,
      winnerNames,
      amount: pot.amount
    });

    if (orderedWinners.length === 1) {
      appendLog(state, `${pot.label} (${pot.amount}) → ${winnerNames[0]}`);
    } else {
      appendLog(state, `${pot.label} (${pot.amount}) поделён: ${winnerNames.join(', ')}`);
    }
  }

  // Update showdown loss streaks & penalties!
  const showdownParticipants = state.players.filter((p) => p.inHand && !p.folded);
  for (const p of showdownParticipants) {
    if ((wonContestedByUid[p.uid] || 0) > 0) {
      // Won (or split) a pot -> resets streak
      p.showdownLossStreak = 0;
    } else {
      // Lost at showdown
      p.showdownLossStreak = (p.showdownLossStreak || 0) + 1;
    }
  }

  // Clear betting fields
  for (const p of state.players) {
    p.roundBet = 0;
    p.totalBet = 0;
    p.actedThisRound = false;
  }

  state.phase = 'hand_over';
  state.pots = [];
  state.potTotal = 0;
  state.turnUid = null;

  const summaryWinners = Array.from(
    new Set(awards.flatMap((a) => a.winnerNames))
  ).join(', ');
  state.banner = `Победитель: ${summaryWinners}`;

  state.lastHandResult = {
    handNumber: state.handNumber,
    reason: 'showdown',
    awards
  };

  // Trigger bust (+20 portion) and 3-loss sip penalties
  checkBustPenalties(state);
  checkShowdownSipPenalties(state, showdownParticipants);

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
    if (p.inHand && p.chips === 0 && !state.pendingPenalties[p.uid]) {
      const safeMode = (p.alcoholPortions || 0) >= ALCOHOL_PORTION_LIMIT;
      const hadThreeLosses = (p.showdownLossStreak || 0) >= SHOWDOWN_LOSS_SIP_THRESHOLD;
      if (hadThreeLosses) {
        // Avoid double penalty on the exact same hand when busting on 3rd loss
        p.showdownLossStreak = 0;
      }
      state.pendingPenalties[p.uid] = {
        uid: p.uid,
        type: 'portion',
        rebuyAmount: STARTING_CHIPS,
        safeMode,
        dare: safeMode ? pickRandomDare() : null,
        title: safeMode ? 'Фишки кончились — вода или задание' : 'Фишки кончились — выпей одну порцию',
        subtitle: safeMode
          ? `Достигнут лимит ${ALCOHOL_PORTION_LIMIT} порций: только вода или задание, затем +${STARTING_CHIPS} фишек.`
          : `Можно безалкогольный напиток или пропустить. После подтверждения получишь +${STARTING_CHIPS} фишек.`
      };
      appendLog(
        state,
        safeMode
          ? `${p.name} без фишек: вода или задание (лимит 4 порции), затем +${STARTING_CHIPS}`
          : `${p.name} без фишек: «Выпей одну порцию», затем +${STARTING_CHIPS}`
      );
    }
  }
}

function checkShowdownSipPenalties(state, showdownParticipants) {
  for (const p of showdownParticipants) {
    if ((p.showdownLossStreak || 0) >= SHOWDOWN_LOSS_SIP_THRESHOLD) {
      p.showdownLossStreak = 0;
      // Don't overwrite a bust portion penalty
      if (state.pendingPenalties[p.uid]) continue;

      const safeMode = (p.alcoholPortions || 0) >= ALCOHOL_PORTION_LIMIT;
      state.pendingPenalties[p.uid] = {
        uid: p.uid,
        type: 'sip',
        rebuyAmount: 0,
        safeMode,
        dare: safeMode ? pickRandomDare() : null,
        title: safeMode ? '3 проигрыша на вскрытии — вода или задание' : '3 проигрыша подряд — сделай глоток',
        subtitle: safeMode
          ? `Лимит ${ALCOHOL_PORTION_LIMIT} порций достигнут: вместо алкоголя вода или задание (или пропустить).`
          : 'Глоток не идёт в счёт 4 порций. Можно безалкогольно или пропустить.'
      };
      appendLog(
        state,
        safeMode
          ? `${p.name}: 3 проигрыша подряд на вскрытии — вода или задание`
          : `${p.name}: 3 проигрыша подряд на вскрытии — «Сделай глоток»`
      );
    }
  }
}

/**
 * Reroll dare on an active safe-mode penalty.
 */
export function rerollPenaltyDare(rawRoom, targetUid, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== targetUid && actorUid !== room.hostUid) {
    throw new Error('Нет прав менять задание');
  }
  const pen = room.state.pendingPenalties?.[targetUid];
  if (!pen || !pen.safeMode) return room;

  pen.dare = pickRandomDare(pen.dare);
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
    throw new Error('Подтвердить карточку может сам игрок или ведущий');
  }

  const pen = room.state.pendingPenalties?.[targetUid];
  if (!pen) return room;

  const player = room.state.players.find((p) => p.uid === targetUid);
  if (!player) {
    delete room.state.pendingPenalties[targetUid];
    return room;
  }

  if (pen.safeMode && choice === 'alcohol') {
    throw new Error('После 4 порций доступны только вода, задание или пропуск');
  }

  pushHistory(room);

  if (choice === 'alcohol') {
    if (pen.type === 'portion') {
      player.alcoholPortions = (player.alcoholPortions || 0) + 1;
      appendLog(stateLogTarget(room), `${player.name}: выпил(а) порцию (${player.alcoholPortions}/${ALCOHOL_PORTION_LIMIT})`);
    } else {
      // Sip does NOT count towards the 4-portion limit!
      player.sipsCount = (player.sipsCount || 0) + 1;
      appendLog(stateLogTarget(room), `${player.name}: сделал(а) глоток`);
    }
  } else if (choice === 'non_alc') {
    player.nonAlcCount = (player.nonAlcCount || 0) + 1;
    appendLog(stateLogTarget(room), `${player.name}: выбрал(а) безалкогольный вариант`);
  } else if (choice === 'water') {
    player.waterCount = (player.waterCount || 0) + 1;
    appendLog(stateLogTarget(room), `${player.name}: выпил(а) воды`);
  } else if (choice === 'dare') {
    player.daresCount = (player.daresCount || 0) + 1;
    appendLog(stateLogTarget(room), `${player.name}: выполнил(а) задание`);
  } else if (choice === 'skip') {
    player.skippedCount = (player.skippedCount || 0) + 1;
    appendLog(stateLogTarget(room), `${player.name}: пропустил(а)`);
  } else {
    throw new Error(`Неизвестный вариант: ${choice}`);
  }

  if (pen.rebuyAmount > 0) {
    player.chips += pen.rebuyAmount;
    appendLog(stateLogTarget(room), `${player.name} получает +${pen.rebuyAmount} фишек`);
  }

  delete room.state.pendingPenalties[targetUid];
  room.updatedAt = now;
  return room;
}

function stateLogTarget(room) {
  return room.state;
}

/**
 * Undo last state snapshot (host only).
 */
export function undoLastAction(rawRoom, actorUid, now = Date.now()) {
  const room = normalizeRoom(rawRoom);
  if (actorUid !== room.hostUid) {
    throw new Error('Отменять действия может только ведущий');
  }
  if (!room.history || room.history.length === 0) {
    throw new Error('Нет шагов для отмены');
  }

  const previous = room.history.pop();
  room.state = normalizeState(previous);
  appendLog(room.state, 'Ведущий отменил последнее действие');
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
