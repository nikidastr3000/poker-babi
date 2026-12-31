import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTING_CHIPS,
  ALCOHOL_PORTION_LIMIT,
  createRoomData,
  normalizeState,
  addPlayerToRoom,
  renamePlayer,
  removePlayerFromRoom,
  movePlayerSeat,
  transferHost,
  rebindPlayerUid,
  startNewHand,
  confirmDeal,
  getAvailableActions,
  applyPlayerAction,
  buildPots,
  getPotTotal,
  resolveShowdown,
  resolvePenalty,
  rerollPenaltyDare,
  undoLastAction
} from '../js/engine.js';
import { executeRoomCommand } from '../js/commands.js';
import { parseFirebaseConfigInput } from '../js/firebase-config.js';
import { t, tp, formatError, formatLogEntry } from '../js/i18n.js';
import { getDareByIndex, pickRandomDareIndex } from '../js/dares.js';

function makeTable(names = ['Аня', 'Боря', 'Вика']) {
  let room = createRoomData('K7M4', 'u1', names[0]);
  for (let i = 1; i < names.length; i++) {
    room = addPlayerToRoom(room, `u${i + 1}`, names[i]);
  }
  return room;
}

function totalChipsOnTable(room) {
  const inStacks = room.state.players.reduce((s, p) => s + p.chips, 0);
  const inPot = room.state.potTotal;
  return inStacks + inPot;
}

function runCheckDownToShowdown(room, hostUid = 'u1') {
  while (room.state.phase === 'betting' || room.state.phase === 'deal') {
    if (room.state.phase === 'deal') {
      room = confirmDeal(room, hostUid);
    } else {
      const opts = getAvailableActions(room.state, room.state.turnUid);
      room = applyPlayerAction(room, room.state.turnUid, opts.canCheck ? 'check' : 'call');
    }
  }
  return room;
}

test('3-player blinds, deal gate (Flop/Turn/River), betting rounds, and fold win', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  room = startNewHand(room, 'u1');

  assert.equal(room.state.dealerIndex, 0);
  assert.equal(room.state.sbUid, 'u2');
  assert.equal(room.state.bbUid, 'u3');
  assert.equal(room.state.turnUid, 'u1');
  assert.equal(room.state.boardCardsRevealed, 0);
  assert.equal(room.state.potTotal, 3);
  assert.equal(totalChipsOnTable(room), 60);

  room = applyPlayerAction(room, 'u1', 'call');
  room = applyPlayerAction(room, 'u2', 'fold');
  const bbOpts = getAvailableActions(room.state, 'u3');
  assert.equal(bbOpts.canCheck, true);
  assert.equal(bbOpts.canCall, false);
  room = applyPlayerAction(room, 'u3', 'check');

  // Enters Deal Gate for Flop!
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.street, 'flop');
  assert.equal(room.state.boardCardsRevealed, 0);
  assert.throws(() => confirmDeal(room, 'u2'), /ведущий/);
  room = confirmDeal(room, 'u1');

  assert.equal(room.state.phase, 'betting');
  assert.equal(room.state.street, 'flop');
  assert.equal(room.state.boardCardsRevealed, 3);
  assert.equal(room.state.turnUid, 'u3');
  assert.equal(totalChipsOnTable(room), 60);

  // Undo walks cleanly back to Deal Gate
  room = undoLastAction(room, 'u1');
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.street, 'flop');
  room = confirmDeal(room, 'u1');

  // u3 bets 4, u1 folds -> u3 wins 9
  room = applyPlayerAction(room, 'u3', 'raise', 4);
  room = applyPlayerAction(room, 'u1', 'fold');
  assert.equal(room.state.phase, 'hand_over');
  assert.equal(room.state.lastHandResult.reason, 'fold');
  assert.equal(room.state.players[2].chips, 23);
  assert.equal(room.state.players[0].showdownLossStreak, 0);
  assert.equal(totalChipsOnTable(room), 60);
});

test('Heads-up rules: dealer is SB first preflop, BB first postflop', () => {
  let room = makeTable(['Аня', 'Боря']);
  room = startNewHand(room, 'u1');

  assert.equal(room.state.sbUid, 'u1');
  assert.equal(room.state.bbUid, 'u2');
  assert.equal(room.state.turnUid, 'u1');

  room = applyPlayerAction(room, 'u1', 'call');
  room = applyPlayerAction(room, 'u2', 'check');
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.street, 'flop');
  room = confirmDeal(room, 'u1');

  assert.equal(room.state.phase, 'betting');
  assert.equal(room.state.turnUid, 'u2');
});

test('All-in runout steps through Flop -> Turn -> River deal gates AND supports skipToShowdown', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  room.state.players[0].chips = 6;
  room.state.players[1].chips = 15;
  room.state.players[2].chips = 20;

  room = startNewHand(room, 'u1');
  room = applyPlayerAction(room, 'u1', 'all_in');
  room = applyPlayerAction(room, 'u2', 'all_in');
  // Because u1 & u2 are all-in, u3 only gets Call (cannot raise into nobody!)
  const u3Opts = getAvailableActions(room.state, 'u3');
  assert.equal(u3Opts.canRaise, false);
  assert.equal(u3Opts.canAllIn, false);
  assert.equal(u3Opts.canCall, true);
  assert.equal(u3Opts.callAmount, 13);

  room = applyPlayerAction(room, 'u3', 'call');
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.street, 'flop');
  assert.equal(room.state.isAllInRunout, true);

  // Step Flop -> Turn -> River -> Showdown
  room = confirmDeal(room, 'u1');
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.street, 'turn');
  assert.equal(room.state.boardCardsRevealed, 3);

  room = confirmDeal(room, 'u1');
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.street, 'river');
  assert.equal(room.state.boardCardsRevealed, 4);

  room = confirmDeal(room, 'u1');
  assert.equal(room.state.phase, 'showdown');
  assert.equal(room.state.boardCardsRevealed, 5);
  assert.equal(room.state.pots.length, 2);
  assert.equal(room.state.pots[0].amount, 18);
  assert.equal(room.state.pots[1].amount, 18);
  assert.equal(totalChipsOnTable(room), 41);

  // Undo back to deal gate and test skipToShowdown fast path
  room = undoLastAction(room, 'u1');
  assert.equal(room.state.phase, 'deal');
  room = undoLastAction(room, 'u1');
  assert.equal(room.state.street, 'turn');
  room = confirmDeal(room, 'u1', { skipToShowdown: true });
  assert.equal(room.state.phase, 'showdown');
  assert.equal(room.state.boardCardsRevealed, 5);

  // Cross-pot transitivity guard: u3 wins main pot, cannot award side pot to u2!
  assert.throws(
    () => resolveShowdown(room, 'u1', { pot_0: ['u3'], pot_1: ['u2'] }),
    /Противоречивый/
  );

  room = resolveShowdown(room, 'u1', { pot_0: ['u3'], pot_1: ['u3'] });
  assert.equal(room.state.players[0].chips, 0);
  assert.equal(room.state.players[1].chips, 0);
  assert.equal(room.state.players[2].chips, 41);
  assert.equal(room.state.pendingPenalties.u1.type, 'portion');
  assert.throws(() => startNewHand(room, 'u1'), /подтвердить карточку/);
});

test('Bug fix: Unresolved sip + bust next hand upgrades cleanly to +20 rebuy (no 0-chip soft-lock!)', () => {
  let room = makeTable(['Аня', 'Боря']);
  room.state.players[1].showdownLossStreak = 2;

  // Hand 1: u2 loses 3rd showdown -> gets sip (rebuyAmount: 0)
  room = startNewHand(room, 'u1');
  room = runCheckDownToShowdown(room);
  room = resolveShowdown(room, 'u1', { pot_0: ['u1'] });
  assert.equal(room.state.pendingPenalties.u2.type, 'sip');
  assert.equal(room.state.pendingPenalties.u2.rebuyAmount, 0);

  // Host starts Hand 2 while u2 still hasn't confirmed sip, and u2 busts to 0!
  room = startNewHand(room, 'u1');
  room = applyPlayerAction(room, room.state.turnUid, 'all_in');
  room = applyPlayerAction(room, room.state.turnUid, 'call');
  room = confirmDeal(room, 'u1', { skipToShowdown: true });
  room = resolveShowdown(room, 'u1', { pot_0: ['u1'] });

  assert.equal(room.state.players[1].chips, 0);
  // MUST have upgraded from sip -> portion with +20 rebuy!
  assert.equal(room.state.pendingPenalties.u2.type, 'portion');
  assert.equal(room.state.pendingPenalties.u2.rebuyAmount, STARTING_CHIPS);

  room = resolvePenalty(room, 'u2', 'u2', 'alcohol');
  assert.equal(room.state.players[1].chips, STARTING_CHIPS);
});

test('Bug fix: Incomplete all-in raise does NOT reopen raising for players who already acted', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  room.state.players[0].chips = 20;
  room.state.players[1].chips = 9;
  room.state.players[2].chips = 20;

  room = startNewHand(room, 'u1');
  room = applyPlayerAction(room, 'u1', 'call');
  room = applyPlayerAction(room, 'u2', 'call');
  room = applyPlayerAction(room, 'u3', 'check');
  room = confirmDeal(room, 'u1'); // Flop: u2 acts first (left of dealer u1)

  // u2 checks, u3 bets 6, u1 calls 6, u2 shoves all-in for 7 (+1 < 6 min raise!)
  room = applyPlayerAction(room, 'u2', 'check');
  room = applyPlayerAction(room, 'u3', 'raise', 6);
  room = applyPlayerAction(room, 'u1', 'call');
  room = applyPlayerAction(room, 'u2', 'all_in');

  assert.equal(room.state.turnUid, 'u3');
  const u3Opts = getAvailableActions(room.state, 'u3');
  assert.equal(u3Opts.canCall, true);
  assert.equal(u3Opts.callAmount, 1);
  assert.equal(u3Opts.canRaise, false);
  assert.equal(u3Opts.canAllIn, false);
  assert.equal(u3Opts.canReopen, false);
});

test('Bug fix: Short blinds cap currentBet properly and sole non-all-in player covering bet is not forced to act', () => {
  // HU: SB has 2 chips, BB has 20 chips -> SB calls 1 (all-in for 2) -> goes straight to flop deal gate!
  let room = makeTable(['Аня', 'Боря']);
  room.state.players[0].chips = 2;
  room.state.players[1].chips = 20;
  room = startNewHand(room, 'u1');
  room = applyPlayerAction(room, 'u1', 'call');
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.isAllInRunout, true);

  // 3-way: SB has 1 chip, BB has 1 chip, UTG has 20 -> currentBet capped at 1!
  let r3 = makeTable(['Аня', 'Боря', 'Вика']);
  r3.state.players[1].chips = 1;
  r3.state.players[2].chips = 1;
  r3 = startNewHand(r3, 'u1');
  assert.equal(r3.state.currentBet, 1);
  const u1Opts = getAvailableActions(r3.state, 'u1');
  assert.equal(u1Opts.callAmount, 1);
  assert.equal(u1Opts.canRaise, false);
});

test('Bug fix: buildPots handles folded dead money without negative totalBet; uncalled clears allIn', () => {
  const players = [
    { uid: 'u1', inHand: true, folded: false, totalBet: 5 },
    { uid: 'u2', inHand: true, folded: true, totalBet: 10 },
    { uid: 'u3', inHand: true, folded: false, totalBet: 15 }
  ];
  const { pots, uncalledReturns, uncontestedWins } = buildPots(players);
  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 15);
  assert.deepEqual(uncalledReturns, [{ uid: 'u3', amount: 5 }]);
  assert.deepEqual(uncontestedWins, [{ uid: 'u3', amount: 10 }]);

  // Also test with deadBets from a player removed mid-hand
  const withDead = buildPots(
    [
      { uid: 'u1', inHand: true, folded: false, totalBet: 10 },
      { uid: 'u3', inHand: true, folded: false, totalBet: 10 }
    ],
    [{ uid: 'removed_u2', amount: 8 }]
  );
  assert.equal(withDead.pots[0].amount, 28);
  assert.equal(getPotTotal(
    [
      { totalBet: 10 },
      { totalBet: 10 }
    ],
    [{ uid: 'removed_u2', amount: 8 }]
  ), 28);
});

test('Bug fix: movePlayerSeat validation, dealer preservation, mid-hand removal, renamePlayer, and Undo sync', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  assert.throws(() => movePlayerSeat(room, 'u1', undefined, 'u1'), /направление/);
  assert.throws(() => movePlayerSeat(room, 'u1', '1', 'u1'), /направление/);
  assert.throws(() => movePlayerSeat(room, 'u1', 1.5, 'u1'), /направление/);

  // Duplicate name check works even on existing uid
  assert.throws(() => addPlayerToRoom(room, 'u1', 'боря'), /уже за столом/);

  // Rename player works in lobby & mid-hand, syncs Undo history!
  room = startNewHand(room, 'u1'); // dealer u1 (index 0)
  room = renamePlayer(room, 'u2', 'Борис', 'u2');
  assert.equal(room.state.players[1].name, 'Борис');
  assert.throws(() => renamePlayer(room, 'u1', 'Взлом', 'u2'), /Нет прав/);
  assert.throws(() => renamePlayer(room, 'u2', 'вика', 'u2'), /уже за столом/);
  // Rename persists across Undo!
  room = applyPlayerAction(room, 'u1', 'call');
  room = undoLastAction(room, 'u1');
  assert.equal(room.state.players[1].name, 'Борис');

  // Mid-hand removal of u2 (SB, posted 1) keeps 1 chip in deadBets and keeps potTotal = 3!
  room = removePlayerFromRoom(room, 'u2', 'u1');
  assert.equal(room.state.players.length, 2);
  assert.equal(room.state.potTotal, 3);
  assert.equal(room.state.deadBets.length, 1);
  assert.equal(room.state.deadBets[0].amount, 1);
  assert.equal(room.state.dealerIndex, 0); // u1 is still dealer

  // transferHost + Undo must not split-brain isHost
  let r2 = makeTable(['Аня', 'Боря', 'Вика']);
  r2 = startNewHand(r2, 'u1');
  r2 = transferHost(r2, 'u2', 'u1');
  r2 = undoLastAction(r2, 'u2');
  assert.equal(r2.hostUid, 'u2');
  assert.equal(r2.state.players.find((p) => p.uid === 'u2').isHost, true);
  assert.equal(r2.state.players.find((p) => p.uid === 'u1').isHost, false);
  assert.deepEqual(Object.keys(r2.playerUids).sort(), r2.state.players.map((p) => p.uid).sort());
});

test('3 showdown losses -> sip; 4 alcohol portions -> strict safeMode; non-repeating dares', () => {
  let room = makeTable(['Аня', 'Боря']);
  for (let i = 1; i <= ALCOHOL_PORTION_LIMIT; i++) {
    room = startNewHand(room, 'u1');
    room = applyPlayerAction(room, room.state.turnUid, 'all_in');
    room = applyPlayerAction(room, room.state.turnUid, 'call');
    room = confirmDeal(room, 'u1', { skipToShowdown: true });
    room = resolveShowdown(room, 'u1', { pot_0: ['u1'] });
    assert.throws(() => resolvePenalty(room, 'u2', 'u2', 'water'), /Недоступный/);
    room = resolvePenalty(room, 'u2', 'u2', 'alcohol');
    assert.equal(room.state.players[1].alcoholPortions, i);
  }

  room = startNewHand(room, 'u1');
  room = applyPlayerAction(room, room.state.turnUid, 'all_in');
  room = applyPlayerAction(room, room.state.turnUid, 'call');
  room = confirmDeal(room, 'u1', { skipToShowdown: true });
  room = resolveShowdown(room, 'u1', { pot_0: ['u1'] });

  const pen = room.state.pendingPenalties.u2;
  assert.equal(pen.safeMode, true);
  assert.throws(() => resolvePenalty(room, 'u2', 'u2', 'alcohol'), /После 4 порций/);
  assert.throws(() => resolvePenalty(room, 'u2', 'u2', 'non_alc'), /После 4 порций/);

  // Reroll avoids last 3 indices
  const firstIdx = pen.dareIndex;
  room = rerollPenaltyDare(room, 'u2', 'u2');
  const secondIdx = room.state.pendingPenalties.u2.dareIndex;
  assert.notEqual(secondIdx, firstIdx);
  room = rerollPenaltyDare(room, 'u2', 'u2');
  const thirdIdx = room.state.pendingPenalties.u2.dareIndex;
  assert.notEqual(thirdIdx, firstIdx);
  assert.notEqual(thirdIdx, secondIdx);

  room = resolvePenalty(room, 'u2', 'u2', 'dare');
  assert.equal(room.state.players[1].daresCount, 1);
  assert.equal(room.state.players[1].chips, STARTING_CHIPS);

  const picked = pickRandomDareIndex([0, 1, 2], () => 0);
  assert.equal(picked, 3);
});

test('Split pot odd-chip rule records exact per-player payouts', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  room = startNewHand(room, 'u1'); // Dealer u1, SB u2, BB u3
  room = applyPlayerAction(room, 'u1', 'call');
  room = applyPlayerAction(room, 'u2', 'fold');
  room = applyPlayerAction(room, 'u3', 'check');
  room = runCheckDownToShowdown(room);
  assert.equal(room.state.pots[0].amount, 5);

  room = resolveShowdown(room, 'u1', { pot_0: ['u1', 'u3'] });
  const award = room.state.lastHandResult.awards[0];
  assert.equal(award.payouts.u3, 3); // closer left of dealer
  assert.equal(award.payouts.u1, 2);
  assert.equal(room.state.players[2].chips, 21);
  assert.equal(room.state.players[0].chips, 20);
  assert.equal(totalChipsOnTable(room), 60);
});

test('Command dispatcher enforces host_act_for_turn expectedTurnUid & rename_player & confirm_deal', () => {
  let room = createRoomData('P2P9', 'host1', 'Никита');
  room = executeRoomCommand(room, 'guest1', 'join', { name: 'Данил' });
  room = executeRoomCommand(room, 'host1', 'start_hand');
  room = executeRoomCommand(room, 'host1', 'bet', { action: 'call' });
  assert.equal(room.state.turnUid, 'guest1');

  // Stale expectedTurnUid rejected!
  assert.throws(
    () => executeRoomCommand(room, 'host1', 'host_act_for_turn', { action: 'fold', expectedTurnUid: 'host1' }),
    /перешёл/
  );
  room = executeRoomCommand(room, 'host1', 'host_act_for_turn', { action: 'check', expectedTurnUid: 'guest1' });
  assert.equal(room.state.phase, 'deal');
  room = executeRoomCommand(room, 'host1', 'confirm_deal');
  assert.equal(room.state.phase, 'betting');
  assert.equal(room.state.street, 'flop');
});

test('i18n UK/EN/RU translations, pluralization, structured logs, errors, and dares', () => {
  assert.equal(tp('chips', 1, 'uk'), '1 фішка');
  assert.equal(tp('chips', 2, 'uk'), '2 фішки');
  assert.equal(tp('chips', 5, 'uk'), '5 фішок');
  assert.equal(tp('chips', 1, 'en'), '1 chip');
  assert.equal(tp('chips', 5, 'en'), '5 chips');
  assert.equal(tp('pots', 2, 'ru'), '2 банка');

  assert.equal(t('street.flop', {}, 'uk'), 'Флоп');
  assert.equal(t('street.flop', {}, 'en'), 'Flop');
  assert.ok(getDareByIndex(0, 'uk').length > 10);
  assert.ok(getDareByIndex(0, 'en').length > 10);
  assert.ok(getDareByIndex(0, 'ru').length > 10);

  const err = { code: 'DUPLICATE_NAME', message: 'fallback' };
  assert.ok(formatError(err, 'en').includes('already taken'));
  assert.ok(formatError(err, 'uk').includes('уже за столом'));

  const logEntry = { k: 'log.action_call', p: { name: 'Alina', amount: 4 } };
  assert.equal(formatLogEntry(logEntry, 'en'), 'Alina: Call 4');
  assert.equal(formatLogEntry(logEntry, 'uk'), 'Alina: Колл 4');
  assert.equal(formatLogEntry('Legacy string', 'en'), 'Legacy string');
});

test('Full Firebase Console snippet parser handles import statement and inline comments', () => {
  const parsed = parseFirebaseConfigInput(`
    import { initializeApp } from "firebase/app";
    const firebaseConfig = {
      apiKey: "AIzaSyExampleKey123456789", // inline comment
      databaseURL: "https://poker-babi-default-rtdb.europe-west1.firebasedatabase.app",
      projectId: "poker-babi",
    };
  `);
  assert.equal(parsed.apiKey, 'AIzaSyExampleKey123456789');
  assert.equal(parsed.projectId, 'poker-babi');
});

test('rebindPlayerUid migrates active state and undo history cleanly', () => {
  let room = createRoomData('RCLM', 'h1', 'Никита');
  room = executeRoomCommand(room, 'h1', 'host_add_player', { name: 'Боря', uid: 'old_borya' });
  room = startNewHand(room, 'h1');
  room = applyPlayerAction(room, 'h1', 'call');
  room = rebindPlayerUid(room, 'old_borya', 'new_borya');
  assert.equal(room.state.turnUid, 'new_borya');
  room = undoLastAction(room, 'h1');
  assert.equal(room.state.bbUid, 'new_borya');
  assert.throws(() => rebindPlayerUid(room, 'h1', 'h2'), /ведущего/);
});

test('Hardened dual-broker P2PBackend E2E: stateSeq dedup, no pre-hello leak, spoof guard, reclaim & close', async () => {
  const { encodePublish, parseMqttPackets } = await import('../js/mqtt-ws.js');
  const { P2PBackend } = await import('../js/p2p.js');

  const brokers = new Map();
  const getBroker = (url) => {
    if (!brokers.has(url)) brokers.set(url, { retained: new Map(), clients: new Set() });
    return brokers.get(url);
  };

  class MockMqttWs {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.broker = getBroker(url);
      this.subs = new Set();
      queueMicrotask(() => {
        this.readyState = 1;
        this.broker.clients.add(this);
        if (this.onopen) this.onopen();
      });
    }
    _emit(bytes) {
      if (this.readyState === 1 && this.onmessage) {
        this.onmessage({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
      }
    }
    send(raw) {
      const data = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const type = (data[0] >>> 4) & 0x0f;
      if (type === 1) {
        queueMicrotask(() => this._emit(Uint8Array.of(0x20, 0x02, 0x00, 0x00)));
      } else if (type === 8) {
        let idx = 1;
        while (idx < data.length && (data[idx++] & 0x80) !== 0) { /* varint */ }
        const packetId = (data[idx] << 8) | data[idx + 1];
        idx += 2;
        const added = [];
        while (idx < data.length) {
          const tLen = (data[idx] << 8) | data[idx + 1];
          idx += 2;
          const topic = new TextDecoder().decode(data.subarray(idx, idx + tLen));
          idx += tLen + 1;
          this.subs.add(topic);
          added.push(topic);
        }
        queueMicrotask(() => {
          this._emit(Uint8Array.of(0x90, 2 + added.length, (packetId >>> 8) & 0xff, packetId & 0xff, ...added.map(() => 0)));
          for (const topic of added) {
            if (this.broker.retained.has(topic)) {
              this._emit(encodePublish(topic, this.broker.retained.get(topic), { retain: true }));
            }
          }
        });
      } else if (type === 3) {
        const { packets } = parseMqttPackets(data);
        for (const pkt of packets) {
          if (pkt.retain) {
            if (pkt.payload === '') this.broker.retained.delete(pkt.topic);
            else this.broker.retained.set(pkt.topic, pkt.payload);
          }
          for (const client of this.broker.clients) {
            if (client.subs.has(pkt.topic)) {
              const bytes = encodePublish(pkt.topic, pkt.payload, { retain: pkt.retain });
              queueMicrotask(() => client._emit(bytes));
            }
          }
        }
      } else if (type === 12) {
        queueMicrotask(() => this._emit(Uint8Array.of(0xd0, 0x00)));
      } else if (type === 14) {
        this.close();
      }
    }
    close() {
      this.readyState = 3;
      this.broker.clients.delete(this);
      if (this.onclose) this.onclose();
    }
  }

  const testBrokers = ['wss://mock-a/mqtt', 'wss://mock-b/mqtt'];
  let hostState = null;
  let guestState = null;
  let guestEmitCount = 0;
  let guest2LeakedStates = 0;
  let closedMsg = null;

  const host = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'host_u' });
  host.onState((r) => { hostState = r; });

  const guest1 = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'guest_u1' });
  guest1.onState((r) => { guestState = r; guestEmitCount++; });
  guest1.onClosed((m) => { closedMsg = m; });

  const guest2 = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'guest_u2' });
  guest2.onState(() => { guest2LeakedStates++; });
  const guest2Reclaim = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'guest_u2' });

  try {
    const created = await host.createRoom('Никита');
    await new Promise((r) => setTimeout(r, 25));

    await guest1.joinRoom(created.code, 'Данил');
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(hostState.state.players.length, 2);
    assert.equal(guestState.state.players.length, 2);

    // Count emits for a single host dispatch across BOTH brokers -> MUST be exactly 1!
    const beforeCount = guestEmitCount;
    await host.dispatch('start_hand');
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(guestEmitCount - beforeCount, 1);
    assert.equal(guestState.history.length, 0);
    assert.ok(guestState.historyCount >= 1);

    // Host spoofing via raw cmd publish must be ignored!
    const spoofWs = getBroker(testBrokers[0]);
    const spoofCmd = JSON.stringify({ reqId: 'sp1', type: 'cmd', uid: 'host_u', command: 'undo' });
    for (const c of spoofWs.clients) {
      if (c.subs.has(`pbabi/v2/r/${created.code}/cmd`)) {
        c._emit(encodePublish(`pbabi/v2/r/${created.code}/cmd`, spoofCmd));
      }
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(hostState.state.phase, 'betting'); // NOT undone!

    // Rejected guest2 MUST receive ZERO leaked retained states!
    await assert.rejects(
      () => guest2.joinRoom(created.code, 'Данил'),
      (err) => err.code === 'NAME_IN_USE'
    );
    assert.equal(guest2LeakedStates, 0);

    // Reclaim succeeds on fresh instance
    await guest2Reclaim.joinRoom(created.code, 'Данил', { forceReclaim: true });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(hostState.state.players.find((p) => p.name === 'Данил').uid, 'guest_u2');

    // Close notifies guests cleanly
    let guest2Closed = null;
    guest2Reclaim.onClosed((m) => { guest2Closed = m; });
    host.closeRoomAsHost();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(guest2Closed);
  } finally {
    host.destroy();
    guest1.destroy();
    guest2.destroy();
    guest2Reclaim.destroy();
  }
});

test('Regression: normalizeState coerces spoofed HTML strings in numeric fields to 0', () => {
  const dirty = normalizeState({
    phase: 'showdown',
    handNumber: '<img src=x onerror=alert(1)>',
    potTotal: '<script>1</script>',
    players: [{ uid: 'u1', name: 'Alina', chips: '<b>99</b>', roundBet: 'NaN', totalBet: 'x' }],
    pots: [{ id: 'pot_0', potIndex: 0, amount: '<svg onload=1>', eligibleUids: ['u1'] }]
  });
  assert.equal(dirty.handNumber, 0);
  assert.equal(dirty.potTotal, 0);
  assert.equal(dirty.players[0].chips, 0);
  assert.equal(dirty.players[0].roundBet, 0);
  assert.equal(dirty.players[0].totalBet, 0);
  assert.equal(dirty.pots[0].amount, 0);
});

test('Regression: mid-showdown removePlayerFromRoom conserves 100% of chips (uncontested side pot)', () => {
  let room = makeTable(['Alina', 'Borya', 'Vika']);
  room.state.players[0].chips = 10;
  room.state.players[1].chips = 20;
  room.state.players[2].chips = 20;

  room = startNewHand(room, 'u1');
  room = applyPlayerAction(room, 'u1', 'all_in'); // 10
  room = applyPlayerAction(room, 'u2', 'all_in'); // 20
  room = applyPlayerAction(room, 'u3', 'call');   // 20
  room = confirmDeal(room, 'u1', { skipToShowdown: true });

  assert.equal(room.state.phase, 'showdown');
  assert.equal(room.state.pots.length, 2); // pot_0=30, pot_1=20
  assert.equal(totalChipsOnTable(room), 50);

  // Remove u2 mid-showdown: u2's 20 moves to deadBets -> slice (10..20] becomes uncontestedWin (+20) for u3!
  room = removePlayerFromRoom(room, 'u2', 'u1');
  assert.equal(room.state.phase, 'showdown');
  assert.equal(room.state.pots.length, 1);
  assert.equal(room.state.pots[0].amount, 30);
  assert.equal(room.state.players.find((p) => p.uid === 'u3').chips, 20);
  assert.equal(totalChipsOnTable(room), 50); // Zero chips lost!
});

