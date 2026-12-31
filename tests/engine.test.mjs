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

test('MQTT 3.1.1 codec handles Cyrillic UTF-8, large payloads, fragmentation, and QoS-1 packetId', async () => {
  const {
    encodeConnect,
    encodeSubscribe,
    encodePublish,
    encodeRemainingLength,
    parseMqttPackets
  } = await import('../js/mqtt-ws.js');

  assert.deepEqual(encodeRemainingLength(0), [0]);
  assert.deepEqual(encodeRemainingLength(127), [127]);
  assert.deepEqual(encodeRemainingLength(128), [128, 1]);
  assert.deepEqual(encodeRemainingLength(16384), [128, 128, 1]);

  const connectPkt = encodeConnect('клиент_1', 25);
  assert.equal(connectPkt[0], 0x10);
  const subPkt = encodeSubscribe(42, ['pbabi/v2/r/ABCD/state', 'pbabi/v2/r/ABCD/ack/u1']);
  assert.equal(subPkt[0], 0x82);

  // Publish Cyrillic + >16KB payload
  const bigPayload = JSON.stringify({ name: 'Никита', note: 'Фишки'.repeat(4000) });
  const pubBig = encodePublish('pbabi/v2/r/ABCD/state', bigPayload, { retain: true });

  // Fragment into 3 chunks and reassemble
  const part1 = pubBig.slice(0, 17);
  const part2 = pubBig.slice(17, 5000);
  const part3 = pubBig.slice(5000);
  const r1 = parseMqttPackets(part1);
  assert.equal(r1.packets.length, 0);
  const r2 = parseMqttPackets(new Uint8Array([...r1.remainder, ...part2]));
  assert.equal(r2.packets.length, 0);
  const r3 = parseMqttPackets(new Uint8Array([...r2.remainder, ...part3]));
  assert.equal(r3.packets.length, 1);
  assert.equal(r3.packets[0].topic, 'pbabi/v2/r/ABCD/state');
  assert.equal(r3.packets[0].retain, true);
  assert.deepEqual(JSON.parse(r3.packets[0].payload), JSON.parse(bigPayload));

  // Coalesced packets (CONNACK + SUBACK + QoS-1 PUBLISH)
  const connack = Uint8Array.of(0x20, 0x02, 0x00, 0x00);
  const suback = Uint8Array.of(0x90, 0x03, 0x00, 0x2a, 0x00);
  const tBytes = new TextEncoder().encode('a/b');
  const pBytes = new TextEncoder().encode('Привет');
  const bodyLen = 2 + tBytes.length + 2 + pBytes.length;
  const qos1Pub = Uint8Array.of(
    0x32,
    bodyLen,
    0,
    tBytes.length,
    ...tBytes,
    0x00,
    0x07, // packetId = 7
    ...pBytes
  );
  const coalesced = new Uint8Array([...connack, ...suback, ...qos1Pub]);
  const parsed = parseMqttPackets(coalesced);
  assert.equal(parsed.packets.length, 3);
  assert.equal(parsed.packets[0].type, 'connack');
  assert.equal(parsed.packets[1].type, 'suback');
  assert.equal(parsed.packets[1].packetId, 42);
  assert.equal(parsed.packets[2].type, 'publish');
  assert.equal(parsed.packets[2].qos, 1);
  assert.equal(parsed.packets[2].packetId, 7);
  assert.equal(parsed.packets[2].payload, 'Привет');
});

test('rebindPlayerUid migrates active state and undo history; host_add_player enforces host-only', async () => {
  const { rebindPlayerUid } = await import('../js/engine.js');
  const { executeRoomCommand } = await import('../js/commands.js');

  let room = createRoomData('RCLM', 'h1', 'Никита');
  room = executeRoomCommand(room, 'h1', 'host_add_player', { name: 'Боря', uid: 'old_borya' });
  assert.throws(
    () => executeRoomCommand(room, 'old_borya', 'host_add_player', { name: 'Взлом' }),
    /только ведущий/
  );

  room = startNewHand(room, 'h1');
  // Heads-up: h1 is SB/Dealer, old_borya is BB
  room = applyPlayerAction(room, 'h1', 'call');
  assert.equal(room.state.turnUid, 'old_borya');

  // Reclaim Боря's seat from a new browser uid
  room = rebindPlayerUid(room, 'old_borya', 'new_borya');
  assert.equal(room.state.turnUid, 'new_borya');
  assert.equal(room.state.bbUid, 'new_borya');
  assert.equal(room.playerUids.new_borya, true);
  assert.equal(room.playerUids.old_borya, undefined);

  // Undo snapshot also migrated cleanly
  room = undoLastAction(room, 'h1');
  assert.equal(room.state.bbUid, 'new_borya');
  assert.ok(room.state.players.some((p) => p.uid === 'new_borya'));
  assert.ok(!room.state.players.some((p) => p.uid === 'old_borya'));

  // Cannot rebind host seat
  assert.throws(() => rebindPlayerUid(room, 'h1', 'h2'), /ведущего/);
});

test('Dual-broker P2PBackend E2E: dedup, stripped history, seat reclaim, and closeRoomAsHost', async () => {
  const { encodePublish, parseMqttPackets } = await import('../js/mqtt-ws.js');
  const { P2PBackend } = await import('../js/p2p.js');

  // Minimal in-memory dual-broker MQTT-over-WSS simulator
  const brokers = new Map();
  const getBroker = (url) => {
    if (!brokers.has(url)) {
      brokers.set(url, { retained: new Map(), clients: new Set() });
    }
    return brokers.get(url);
  };

  class MockMqttWs {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.broker = getBroker(url);
      this.subs = new Set();
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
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
      const header = data[0];
      const type = (header >>> 4) & 0x0f;
      if (type === 1) {
        // CONNECT -> CONNACK
        queueMicrotask(() => this._emit(Uint8Array.of(0x20, 0x02, 0x00, 0x00)));
      } else if (type === 8) {
        // SUBSCRIBE -> parse topics & send SUBACK + retained matches
        let idx = 1;
        let remLen = 0;
        let mult = 1;
        while (idx < data.length) {
          const b = data[idx++];
          remLen += (b & 0x7f) * mult;
          if ((b & 0x80) === 0) break;
          mult *= 128;
        }
        const packetId = (data[idx] << 8) | data[idx + 1];
        idx += 2;
        const added = [];
        while (idx < data.length) {
          const tLen = (data[idx] << 8) | data[idx + 1];
          idx += 2;
          const topic = new TextDecoder().decode(data.subarray(idx, idx + tLen));
          idx += tLen + 1; // skip qos byte
          this.subs.add(topic);
          added.push(topic);
        }
        queueMicrotask(() => {
          this._emit(Uint8Array.of(0x90, 2 + added.length, (packetId >>> 8) & 0xff, packetId & 0xff, ...added.map(() => 0)));
          for (const topic of added) {
            if (this.broker.retained.has(topic)) {
              const payload = this.broker.retained.get(topic);
              this._emit(encodePublish(topic, payload, { retain: true }));
            }
          }
        });
      } else if (type === 3) {
        // PUBLISH -> store retained & fan out to subscribers on this broker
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
        // PINGREQ -> PINGRESP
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
  let closedMsg = null;

  const host = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'host_u' });
  host.onState((r) => { hostState = r; });

  const guest1 = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'guest_u1' });
  guest1.onState((r) => { guestState = r; });
  guest1.onClosed((m) => { closedMsg = m; });

  const created = await host.createRoom('Никита');
  await new Promise((r) => setTimeout(r, 30));

  // Guest 1 joins across BOTH brokers (dedup prevents duplicate join error!)
  await guest1.joinRoom(created.code, 'Данил');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(hostState.state.players.length, 2);
  assert.equal(guestState.state.players.length, 2);

  // Host starts hand -> history exists on host, MUST be stripped in guest broadcast!
  await host.dispatch('start_hand');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(hostState.history.length >= 1);
  assert.equal(guestState.history.length, 0);
  assert.ok(guestState.historyCount >= 1);

  // Guest 2 (same name, different browser uid) tries without forceReclaim -> NAME_IN_USE
  const guest2 = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'guest_u2' });
  const guest2Reclaim = new P2PBackend({ brokers: testBrokers, WebSocketCtor: MockMqttWs, uid: 'guest_u2' });
  try {
    await assert.rejects(
      () => guest2.joinRoom(created.code, 'Данил'),
      (err) => err.code === 'NAME_IN_USE'
    );

    // Guest 2 retries on fresh instance with forceReclaim: true -> takes over Данил's seat cleanly!
    await guest2Reclaim.joinRoom(created.code, 'Данил', { forceReclaim: true });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(hostState.state.players.length, 2);
    assert.ok(hostState.state.players.some((p) => p.uid === 'guest_u2' && p.name === 'Данил'));

    // Host closes room -> guest receives closed notification and retained snapshot is wiped
    host.closeRoomAsHost();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(closedMsg);
    for (const url of testBrokers) {
      assert.equal(brokers.get(url).retained.size, 0);
    }
  } finally {
    host.destroy();
    guest1.destroy();
    guest2.destroy();
    guest2Reclaim.destroy();
  }
});



