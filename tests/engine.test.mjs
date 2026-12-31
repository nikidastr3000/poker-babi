import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTING_CHIPS,
  ALCOHOL_PORTION_LIMIT,
  createRoomData,
  addPlayerToRoom,
  movePlayerSeat,
  startNewHand,
  getAvailableActions,
  applyPlayerAction,
  buildPots,
  resolveShowdown,
  resolvePenalty,
  undoLastAction
} from '../js/engine.js';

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

test('3-player blinds, betting rounds, and fold win', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  room = startNewHand(room, 'u1');

  // Dealer is u1 (index 0), SB is u2 (1), BB is u3 (2), first to act preflop is u1 (UTG)
  assert.equal(room.state.dealerIndex, 0);
  assert.equal(room.state.sbUid, 'u2');
  assert.equal(room.state.bbUid, 'u3');
  assert.equal(room.state.turnUid, 'u1');
  assert.equal(room.state.potTotal, 3);
  assert.equal(totalChipsOnTable(room), 60);

  // u1 calls 2, u2 folds, u3 checks -> flop!
  room = applyPlayerAction(room, 'u1', 'call');
  assert.equal(room.state.turnUid, 'u2');
  room = applyPlayerAction(room, 'u2', 'fold');
  assert.equal(room.state.turnUid, 'u3');

  const bbOpts = getAvailableActions(room.state, 'u3');
  assert.equal(bbOpts.canCheck, true);
  assert.equal(bbOpts.canCall, false);

  room = applyPlayerAction(room, 'u3', 'check');
  assert.equal(room.state.street, 'flop');
  // Postflop first actor left of dealer u1 (u2 folded) -> u3
  assert.equal(room.state.turnUid, 'u3');
  assert.equal(totalChipsOnTable(room), 60);

  // u3 bets 4, u1 folds -> u3 wins 9 automatically (not showdown)
  room = applyPlayerAction(room, 'u3', 'raise', 4);
  room = applyPlayerAction(room, 'u1', 'fold');
  assert.equal(room.state.phase, 'hand_over');
  assert.equal(room.state.lastHandResult.reason, 'fold');
  assert.equal(room.state.players[2].chips, 23); // 20 - 2 - 4 + 9 = 23
  assert.equal(room.state.players[0].showdownLossStreak, 0); // fold does not count
  assert.equal(totalChipsOnTable(room), 60);
});

test('Heads-up rules: dealer is SB and acts first preflop, second postflop', () => {
  let room = makeTable(['Аня', 'Боря']);
  room = startNewHand(room, 'u1');

  assert.equal(room.state.dealerIndex, 0);
  assert.equal(room.state.sbUid, 'u1');
  assert.equal(room.state.bbUid, 'u2');
  assert.equal(room.state.turnUid, 'u1');

  // u1 calls 1 (to 2), u2 checks -> flop, u2 acts FIRST postflop
  room = applyPlayerAction(room, 'u1', 'call');
  assert.equal(room.state.turnUid, 'u2');
  room = applyPlayerAction(room, 'u2', 'check');

  assert.equal(room.state.street, 'flop');
  assert.equal(room.state.turnUid, 'u2');
});

test('Side pots & uncalled bet return & split pot odd-chip rule', () => {
  const players = [
    { uid: 'u1', inHand: true, folded: false, totalBet: 5 },
    { uid: 'u2', inHand: true, folded: true, totalBet: 10 },
    { uid: 'u3', inHand: true, folded: false, totalBet: 10 },
    { uid: 'u4', inHand: true, folded: false, totalBet: 15 }
  ];
  const { pots, uncalledReturns } = buildPots(players);

  assert.equal(uncalledReturns.length, 1);
  assert.deepEqual(uncalledReturns[0], { uid: 'u4', amount: 5 });
  assert.equal(pots.length, 2);
  assert.equal(pots[0].amount, 20);
  assert.deepEqual(pots[0].eligibleUids, ['u1', 'u3', 'u4']);
  assert.equal(pots[1].amount, 15);
  assert.deepEqual(pots[1].eligibleUids, ['u3', 'u4']);
});

test('All-in side pot full hand, bust penalty +20 rebuy, and Undo', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  // Give Аня 6 chips, Боря 15 chips, Вика 20 chips
  room.state.players[0].chips = 6;
  room.state.players[1].chips = 15;
  room.state.players[2].chips = 20;

  room = startNewHand(room, 'u1');
  // u1 (UTG, 6) goes all-in for 6
  room = applyPlayerAction(room, 'u1', 'all_in');
  // u2 (SB, posted 1, 14 left) goes all-in for total 15
  room = applyPlayerAction(room, 'u2', 'all_in');
  // u3 (BB, posted 2, 18 left) goes all-in for total 20 -> triggers uncalled return of 5 + showdown!
  room = applyPlayerAction(room, 'u3', 'all_in');

  assert.equal(room.state.phase, 'showdown');
  // Uncalled 5 returned to u3 right away!
  assert.equal(room.state.players[2].chips, 5);
  assert.equal(room.state.pots.length, 2);
  assert.equal(room.state.pots[0].amount, 18); // 6*3
  assert.equal(room.state.pots[1].amount, 18); // (15-6)*2
  assert.equal(totalChipsOnTable(room), 41);

  // Host awards main pot to u3, side pot to u3 -> u1 and u2 bust!
  room = resolveShowdown(room, 'u1', {
    pot_0: ['u3'],
    pot_1: ['u3']
  });

  assert.equal(room.state.phase, 'hand_over');
  assert.equal(room.state.players[0].chips, 0);
  assert.equal(room.state.players[1].chips, 0);
  assert.equal(room.state.players[2].chips, 41);
  assert.equal(room.state.pendingPenalties.u1.type, 'portion');
  assert.equal(room.state.pendingPenalties.u2.type, 'portion');

  // Cannot start next hand until busted players confirm their cards
  assert.throws(() => startNewHand(room, 'u1'), /подтвердить карточку/);

  // Oops, host misclicked winner! Undo restores showdown cleanly
  room = undoLastAction(room, 'u1');
  assert.equal(room.state.phase, 'showdown');
  assert.equal(room.state.players[2].chips, 5);
  assert.equal(Object.keys(room.state.pendingPenalties).length, 0);

  // Award properly: u1 wins main pot (18), u2 & u3 split side pot (9 each)
  room = resolveShowdown(room, 'u1', {
    pot_0: ['u1'],
    pot_1: ['u2', 'u3']
  });
  assert.equal(room.state.players[0].chips, 18);
  assert.equal(room.state.players[1].chips, 9);
  assert.equal(room.state.players[2].chips, 14); // 5 + 9
  assert.equal(totalChipsOnTable(room), 41);
});

test('3 consecutive showdown losses -> sip (does NOT count toward 4 portions); fold does not count; win resets', () => {
  let room = makeTable(['Аня', 'Боря']);

  // Helper to run a check-down showdown where winnerUid wins
  function playCheckDownShowdown(r, winnerUid) {
    r = startNewHand(r, 'u1');
    // Preflop: SB calls, BB checks
    r = applyPlayerAction(r, r.state.turnUid, 'call');
    r = applyPlayerAction(r, r.state.turnUid, 'check');
    // Flop, Turn, River: check-check
    for (let i = 0; i < 6; i++) {
      r = applyPlayerAction(r, r.state.turnUid, 'check');
    }
    assert.equal(r.state.phase, 'showdown');
    return resolveShowdown(r, 'u1', { pot_0: [winnerUid] });
  }

  // Loss 1 for u2
  room = playCheckDownShowdown(room, 'u1');
  assert.equal(room.state.players[1].showdownLossStreak, 1);

  // u2 folds next hand -> streak MUST stay 1 ("пас не считается")
  room = startNewHand(room, 'u1');
  if (room.state.turnUid === 'u2') {
    room = applyPlayerAction(room, 'u2', 'fold');
  } else {
    room = applyPlayerAction(room, 'u1', 'call');
    room = applyPlayerAction(room, 'u2', 'fold');
  }
  assert.equal(room.state.players[1].showdownLossStreak, 1);

  // Loss 2 for u2
  room = playCheckDownShowdown(room, 'u1');
  assert.equal(room.state.players[1].showdownLossStreak, 2);

  // Loss 3 for u2 -> triggers sip!
  room = playCheckDownShowdown(room, 'u1');
  assert.equal(room.state.players[1].showdownLossStreak, 0);
  assert.equal(room.state.pendingPenalties.u2.type, 'sip');
  assert.equal(room.state.pendingPenalties.u2.safeMode, false);

  // Resolving alcohol sip MUST NOT increment alcoholPortions!
  room = resolvePenalty(room, 'u2', 'u2', 'alcohol');
  assert.equal(room.state.players[1].sipsCount, 1);
  assert.equal(room.state.players[1].alcoholPortions, 0);

  // Loss 1 again, then win resets streak to 0
  room = playCheckDownShowdown(room, 'u1');
  assert.equal(room.state.players[1].showdownLossStreak, 1);
  room = playCheckDownShowdown(room, 'u2');
  assert.equal(room.state.players[1].showdownLossStreak, 0);
});

test('After 4 alcohol portions, only water or dare (or skip) is allowed', () => {
  let room = makeTable(['Аня', 'Боря']);

  for (let i = 1; i <= ALCOHOL_PORTION_LIMIT; i++) {
    room = startNewHand(room, 'u1');
    room = applyPlayerAction(room, room.state.turnUid, 'all_in');
    room = applyPlayerAction(room, room.state.turnUid, 'call');
    assert.equal(room.state.phase, 'showdown');
    room = resolveShowdown(room, 'u1', { pot_0: ['u1'] });

    const pen = room.state.pendingPenalties.u2;
    assert.equal(pen.type, 'portion');
    assert.equal(pen.safeMode, false);
    room = resolvePenalty(room, 'u2', 'u2', 'alcohol');
    assert.equal(room.state.players[1].chips, STARTING_CHIPS);
    assert.equal(room.state.players[1].alcoholPortions, i);
  }

  // 5th bust -> safeMode MUST be true (only water or dare, alcohol rejected!)
  room = startNewHand(room, 'u1');
  room = applyPlayerAction(room, room.state.turnUid, 'all_in');
  room = applyPlayerAction(room, room.state.turnUid, 'call');
  room = resolveShowdown(room, 'u1', { pot_0: ['u1'] });

  const fifthPen = room.state.pendingPenalties.u2;
  assert.equal(fifthPen.safeMode, true);
  assert.ok(typeof fifthPen.dare === 'string' && fifthPen.dare.length > 5);

  assert.throws(() => resolvePenalty(room, 'u2', 'u2', 'alcohol'), /После 4 порций/);

  room = resolvePenalty(room, 'u2', 'u2', 'dare');
  assert.equal(room.state.players[1].daresCount, 1);
  assert.equal(room.state.players[1].chips, STARTING_CHIPS);
});

test('Host can reorder players in lobby', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  room = movePlayerSeat(room, 'u3', -1, 'u1');
  assert.deepEqual(
    room.state.players.map((p) => p.name),
    ['Аня', 'Вика', 'Боря']
  );
});

test('Odd chip in split pot goes to player closest left of dealer; tie does not increment loss streak', () => {
  let room = makeTable(['Аня', 'Боря', 'Вика']);
  room = startNewHand(room, 'u1'); // Dealer = u1 (index 0), SB = u2 (1), BB = u3 (2)
  // u1 folds, u2 calls (2), u3 raises to 5, u2 calls 5 -> pot = 10; wait let's get odd pot:
  // u1 calls 2, u2 folds (1 dead!), u3 checks -> pot = 5 (odd!)
  room = applyPlayerAction(room, 'u1', 'call');
  room = applyPlayerAction(room, 'u2', 'fold');
  room = applyPlayerAction(room, 'u3', 'check');
  // Check down flop, turn, river (u3 acts first postflop, then u1)
  for (let i = 0; i < 6; i++) {
    room = applyPlayerAction(room, room.state.turnUid, 'check');
  }
  assert.equal(room.state.phase, 'showdown');
  assert.equal(room.state.pots[0].amount, 5);

  // Split 5 between u1 (dealer) and u3 (left of dealer? Wait: order left of dealer idx 0 is idx 1 (u2), idx 2 (u3), idx 0 (u1) -> u3 gets odd chip!)
  room = resolveShowdown(room, 'u1', { pot_0: ['u1', 'u3'] });
  assert.equal(room.state.players[2].chips, 21); // 20 - 2 + 3
  assert.equal(room.state.players[0].chips, 20); // 20 - 2 + 2
  assert.equal(room.state.players[1].chips, 19); // 20 - 1
  assert.equal(room.state.players[0].showdownLossStreak, 0);
  assert.equal(room.state.players[2].showdownLossStreak, 0);
  assert.equal(totalChipsOnTable(room), 60);
});

test('Mid-hand joiner sits out current hand and plays next hand', () => {
  let room = makeTable(['Аня', 'Боря']);
  room = startNewHand(room, 'u1');
  room = addPlayerToRoom(room, 'u3', 'Вика');
  assert.equal(room.state.players[2].inHand, false);
  assert.equal(room.state.players[2].folded, true);

  // Finish hand by fold
  room = applyPlayerAction(room, room.state.turnUid, 'fold');
  // Start next hand -> Вика is now active!
  room = startNewHand(room, 'u1');
  assert.equal(room.state.players[2].inHand, true);
  assert.equal(room.state.players[2].folded, false);
});

test('QR generator and Firebase config snippet parser work cleanly', async () => {
  const { renderQrSvg, generateQrMatrix } = await import('../js/qr.js');
  const { parseFirebaseConfigInput } = await import('../js/firebase-config.js');

  const url = 'https://nikidastr3000.github.io/poker-babi/?room=K7M4';
  const mat = generateQrMatrix(url);
  assert.ok(mat.length >= 29 && mat.length <= 41);
  const svg = renderQrSvg(url);
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'));

  const parsed = parseFirebaseConfigInput(`
    const firebaseConfig = {
      apiKey: "AIzaSyExampleKey123456789",
      authDomain: "poker-babi.firebaseapp.com",
      databaseURL: "https://poker-babi-default-rtdb.europe-west1.firebasedatabase.app",
      projectId: "poker-babi",
    };
  `);
  assert.equal(parsed.apiKey, 'AIzaSyExampleKey123456789');
  assert.equal(parsed.projectId, 'poker-babi');
});

test('Command dispatcher enforces host permissions and supports host_act_for_turn rescue', async () => {
  const { executeRoomCommand } = await import('../js/commands.js');

  let room = createRoomData('P2P9', 'host1', 'Никита');
  room = executeRoomCommand(room, 'guest1', 'join', { name: 'Данил' });

  // Guest cannot start hand
  assert.throws(() => executeRoomCommand(room, 'guest1', 'start_hand'), /только ведущий/);

  // Host starts hand (heads-up: host1 is Dealer/SB and acts first preflop)
  room = executeRoomCommand(room, 'host1', 'start_hand');
  assert.equal(room.state.turnUid, 'host1');

  // Guest cannot act out of turn
  assert.throws(
    () => executeRoomCommand(room, 'guest1', 'bet', { action: 'call' }),
    /ход другого игрока/
  );

  // Host calls -> now it's guest1's turn
  room = executeRoomCommand(room, 'host1', 'bet', { action: 'call' });
  assert.equal(room.state.turnUid, 'guest1');

  // Guest cannot invoke host_act_for_turn
  assert.throws(
    () => executeRoomCommand(room, 'guest1', 'host_act_for_turn', { action: 'check' }),
    /только ведущий/
  );

  // Host CAN rescue disconnected guest via host_act_for_turn!
  room = executeRoomCommand(room, 'host1', 'host_act_for_turn', { action: 'check' });
  assert.equal(room.state.street, 'flop');

  // Guest cannot undo
  assert.throws(() => executeRoomCommand(room, 'guest1', 'undo'), /только ведущий/);

  // Host can undo
  room = executeRoomCommand(room, 'host1', 'undo');
  assert.equal(room.state.street, 'preflop');
  assert.equal(room.state.turnUid, 'guest1');
});


