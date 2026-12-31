import {
  addPlayerToRoom,
  applyPlayerAction,
  confirmDeal,
  movePlayerSeat,
  removePlayerFromRoom,
  renamePlayer,
  rerollPenaltyDare,
  resolvePenalty,
  resolveShowdown,
  startNewHand,
  transferHost,
  undoLastAction
} from './engine.js';
import { makeError } from './i18n.js';

/**
 * Authoritative command executor shared across P2P host, Local table, and Firebase backends.
 * Validates actor permissions and returns the next normalized room state.
 */
export function executeRoomCommand(room, actorUid, command, payload = {}, now = Date.now()) {
  if (!room) throw makeError('ROOM_NOT_FOUND', 'Комната не найдена');
  if (!actorUid) throw makeError('NO_ACTOR_UID', 'Не определён идентификатор игрока');

  const p = payload && typeof payload === 'object' ? payload : {};

  switch (command) {
    case 'join':
      return addPlayerToRoom(room, actorUid, p.name, now);

    case 'host_add_player': {
      if (actorUid !== room.hostUid) {
        throw makeError('HOST_ONLY', 'Добавлять игроков вручную может только ведущий');
      }
      let manualUid = p.uid;
      if (manualUid) {
        if (room.state?.players?.some((pl) => pl.uid === manualUid)) {
          throw makeError('UID_TAKEN', 'Этот идентификатор уже занят другим игроком');
        }
      } else {
        do {
          manualUid = 'manual_' + Math.random().toString(36).slice(2, 10);
        } while (room.state?.players?.some((pl) => pl.uid === manualUid));
      }
      return addPlayerToRoom(room, manualUid, p.name, now);
    }

    case 'rename_player':
      return renamePlayer(room, p.targetUid || actorUid, p.name, actorUid, now);

    case 'start_hand':
      return startNewHand(room, actorUid, now);

    case 'confirm_deal':
      return confirmDeal(room, actorUid, p, now);

    case 'bet':
      return applyPlayerAction(room, actorUid, p.action, p.raiseTo ?? null, now);

    case 'host_act_for_turn': {
      if (actorUid !== room.hostUid) {
        throw makeError('HOST_ONLY', 'Ходить за другого игрока может только ведущий');
      }
      const turnUid = room.state?.turnUid;
      if (!turnUid) {
        throw makeError('NO_ACTIVE_TURN', 'Сейчас нет активного хода');
      }
      if (p.expectedTurnUid && p.expectedTurnUid !== turnUid) {
        throw makeError('TURN_CHANGED', 'Ход уже перешёл к другому игроку');
      }
      return applyPlayerAction(room, turnUid, p.action, p.raiseTo ?? null, now);
    }

    case 'resolve_showdown':
      return resolveShowdown(room, actorUid, p.winnersByPotId, now);

    case 'resolve_penalty':
      return resolvePenalty(room, p.targetUid || actorUid, actorUid, p.choice, now);

    case 'reroll_dare':
      return rerollPenaltyDare(room, p.targetUid || actorUid, actorUid, now);

    case 'undo':
      return undoLastAction(room, actorUid, now);

    case 'move_seat':
      return movePlayerSeat(room, p.targetUid, p.direction, actorUid, now);

    case 'remove_player':
      return removePlayerFromRoom(room, p.targetUid, actorUid, now);

    case 'transfer_host':
      return transferHost(room, p.newHostUid, actorUid, now);

    default:
      throw makeError('UNKNOWN_COMMAND', `Неизвестная команда: ${command}`, { command });
  }
}
