import { addDays, isDueOnOrBefore } from "./dates";
import {
  DEFAULT_SETTINGS,
  type BlipEvent,
  type BlipState,
  type BlipsSettings,
} from "./types";

const MAX_WORKER_HASHES = 32;

function createInitialState(event: BlipEvent): BlipState {
  return {
    id: event.blip,
    status: "active",
    due: addDays(event.date, 1),
    gap: 1,
    deferStreak: 0,
    lastSeen: null,
    lastSeenDateByDevice: {},
    offeredMoves: [],
    offeredMovesContentHash: null,
    putDownMovesByDate: {},
    rejectedMoves: [],
    completedMoves: [],
    workerWriteHashes: [],
    createdAt: event.t,
    lastEventAt: event.t,
  };
}

export function schedule(
  prevState: BlipState | undefined,
  event: BlipEvent,
  settingsOverrides?: Partial<BlipsSettings>,
): BlipState {
  const settings: BlipsSettings = {
    ...DEFAULT_SETTINGS,
    ...settingsOverrides,
  };

  if (event.event === "created") {
    if (prevState) {
      return {
        ...prevState,
        createdAt: event.t < prevState.createdAt ? event.t : prevState.createdAt,
        lastEventAt: event.t > prevState.lastEventAt ? event.t : prevState.lastEventAt,
      };
    }
    return createInitialState(event);
  }

  const base: BlipState = prevState ?? createInitialState(event);
  const next: BlipState = {
    ...base,
    lastSeenDateByDevice: { ...base.lastSeenDateByDevice },
    offeredMoves: [...base.offeredMoves],
    putDownMovesByDate: { ...base.putDownMovesByDate },
    rejectedMoves: [...base.rejectedMoves],
    completedMoves: [...base.completedMoves],
    workerWriteHashes: [...base.workerWriteHashes],
    lastEventAt: event.t > base.lastEventAt ? event.t : base.lastEventAt,
  };

  switch (event.event) {
    case "engaged": {
      if (next.status === "attic") {
        // Editing an attic blip never revives it (§7).
        return next;
      }
      const gap = Math.max(1, settings.engagementGapDays);
      next.gap = gap;
      next.due = addDays(event.date, gap);
      next.deferStreak = 0;
      return next;
    }

    case "defer": {
      if (next.status === "attic") {
        return next;
      }
      if (isDueOnOrBefore(next.due, event.date)) {
        const multiplier = Math.max(1, settings.deferMultiplier);
        const newGap = Math.max(1, next.gap) * multiplier;
        const newStreak = next.deferStreak + 1;
        next.gap = newGap;
        next.due = addDays(event.date, newGap);
        next.deferStreak = newStreak;
        if (newStreak >= settings.atticAfterDefers) {
          next.status = "attic";
        }
      } else {
        // Deferring a blip that isn't due yet pushes its due date out without growing gap/streak.
        next.due = addDays(event.date, Math.max(1, next.gap));
      }
      return next;
    }

    case "retire": {
      next.status = "attic";
      return next;
    }

    case "revive": {
      next.status = "active";
      next.gap = 1;
      next.due = addDays(event.date, 1);
      next.deferStreak = 0;
      return next;
    }

    case "seen": {
      if (next.lastSeen === null || event.t > next.lastSeen) {
        next.lastSeen = event.t;
      }
      const prevDevDate = next.lastSeenDateByDevice[event.dev];
      if (!prevDevDate || event.date > prevDevDate) {
        next.lastSeenDateByDevice[event.dev] = event.date;
      }
      return next;
    }

    case "worker-write": {
      if (!next.workerWriteHashes.includes(event.hash)) {
        next.workerWriteHashes.push(event.hash);
        if (next.workerWriteHashes.length > MAX_WORKER_HASHES) {
          next.workerWriteHashes = next.workerWriteHashes.slice(-MAX_WORKER_HASHES);
        }
      }
      return next;
    }

    case "moves-offered": {
      next.offeredMoves = event.moves.map((m) => ({ ...m }));
      next.offeredMovesContentHash = event.contentHash ?? null;
      return next;
    }

    case "move-done": {
      next.completedMoves.push({
        moveId: event.moveId,
        moveText: event.moveText,
        date: event.date,
      });
      return next;
    }

    case "move-put-down": {
      next.putDownMovesByDate[event.moveId] = event.date;
      return next;
    }

    case "move-rejected": {
      if (!next.rejectedMoves.some((r) => r.moveId === event.moveId)) {
        next.rejectedMoves.push({
          moveId: event.moveId,
          moveText: event.moveText,
          reason: event.reason,
          date: event.date,
        });
      }
      return next;
    }
  }
}

export function shouldLogSeenToday(
  state: BlipState | undefined,
  deviceId: string,
  today: string,
): boolean {
  if (!state) return true;
  return state.lastSeenDateByDevice[deviceId] !== today;
}
