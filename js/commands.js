import {
  addPlayerToRoom,
  applyPlayerAction,
  movePlayerSeat,
  removePlayerFromRoom,
  rerollPenaltyDare,
  resolvePenalty,
  resolveShowdown,
  startNewHand,
  transferHost,
  undoLastAction
} from './engine.js';

/**
 * Authoritative command executor shared across P2P host, Local table, and Firebase backends.
 * Validates actor permissions and returns the next normalized room state.
 */
export function executeRoomCommand(room, actorUid, command, payload = {}, now = Date.now()) {
  if (!room) throw new Error('Комната не найдена');
  if (!actorUid) throw new Error('Не определён идентификатор игрока');

  switch (command) {
    case 'join':
      return addPlayerToRoom(room, actorUid, payload.name, now);

    case 'host_add_player': {
      if (actorUid !== room.hostUid) {
        throw new Error('Добавлять игроков вручную может только ведущий');
      }
      const manualUid = payload.uid || 'manual_' + Math.random().toString(36).slice(2, 8);
      return addPlayerToRoom(room, manualUid, payload.name, now);
    }

    case 'start_hand':
      return startNewHand(room, actorUid, now);

    case 'bet':
      return applyPlayerAction(room, actorUid, payload.action, payload.raiseTo ?? null, now);

    case 'host_act_for_turn': {
      if (actorUid !== room.hostUid) {
        throw new Error('Ходить за другого игрока может только ведущий');
      }
      const turnUid = room.state?.turnUid;
      if (!turnUid) {
        throw new Error('Сейчас нет активного хода');
      }
      return applyPlayerAction(room, turnUid, payload.action, payload.raiseTo ?? null, now);
    }

    case 'resolve_showdown':
      return resolveShowdown(room, actorUid, payload.winnersByPotId, now);

    case 'resolve_penalty':
      return resolvePenalty(room, payload.targetUid || actorUid, actorUid, payload.choice, now);

    case 'reroll_dare':
      return rerollPenaltyDare(room, payload.targetUid || actorUid, actorUid, now);

    case 'undo':
      return undoLastAction(room, actorUid, now);

    case 'move_seat':
      return movePlayerSeat(room, payload.targetUid, payload.direction, actorUid, now);

    case 'remove_player':
      return removePlayerFromRoom(room, payload.targetUid, actorUid, now);

    case 'transfer_host':
      return transferHost(room, payload.newHostUid, actorUid, now);

    default:
      throw new Error(`Неизвестная команда: ${command}`);
  }
}
