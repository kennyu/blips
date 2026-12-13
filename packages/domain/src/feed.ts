import { compareIsoDates, isDueOnOrBefore } from "./dates";
import {
  DEFAULT_SETTINGS,
  type BlipId,
  type BlipState,
  type BlipsSettings,
  type IsoDate,
} from "./types";

export interface ConflictCopyInfo {
  blipId: BlipId;
  primaryPath: string;
  duplicatePaths: string[];
}

export type FeedItem =
  | { kind: "conflict"; conflict: ConflictCopyInfo }
  | { kind: "blip"; state: BlipState; isDue: boolean }
  | { kind: "divider"; label: string };

function compareByLeastRecentlySeen(a: BlipState, b: BlipState): number {
  // Brand-new (never-seen) blips appear first among due blips.
  if (a.lastSeen === null && b.lastSeen !== null) return -1;
  if (a.lastSeen !== null && b.lastSeen === null) return 1;
  if (a.lastSeen !== null && b.lastSeen !== null && a.lastSeen !== b.lastSeen) {
    return a.lastSeen < b.lastSeen ? -1 : 1;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt < b.createdAt ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function compareBySoonestDue(a: BlipState, b: BlipState): number {
  const dueCmp = compareIsoDates(a.due, b.due);
  if (dueCmp !== 0) return dueCmp;
  return compareByLeastRecentlySeen(a, b);
}

export function buildFeed(
  states: ReadonlyMap<string, BlipState>,
  existingBlipIds: ReadonlySet<string>,
  today: IsoDate,
  settingsOverrides?: Partial<BlipsSettings>,
  conflicts?: ReadonlyArray<ConflictCopyInfo>,
): FeedItem[] {
  const settings = { ...DEFAULT_SETTINGS, ...settingsOverrides };
  const due: BlipState[] = [];
  const upcoming: BlipState[] = [];

  for (const id of existingBlipIds) {
    const state = states.get(id);
    if (!state || state.status !== "active") continue;
    if (isDueOnOrBefore(state.due, today)) {
      due.push(state);
    } else {
      upcoming.push(state);
    }
  }

  due.sort(compareByLeastRecentlySeen);
  upcoming.sort(compareBySoonestDue);

  const items: FeedItem[] = [];

  if (conflicts && conflicts.length > 0) {
    const sortedConflicts = [...conflicts]
      .filter((c) => c.duplicatePaths.length > 0)
      .sort((a, b) => (a.primaryPath < b.primaryPath ? -1 : a.primaryPath > b.primaryPath ? 1 : 0));
    for (const conflict of sortedConflicts) {
      items.push({ kind: "conflict", conflict });
    }
  }

  for (const state of due) {
    items.push({ kind: "blip", state, isDue: true });
  }

  if (settings.afterDue === "stop") {
    return items;
  }

  if (settings.afterDue === "divider" && upcoming.length > 0) {
    items.push({ kind: "divider", label: "You're caught up" });
  }

  for (const state of upcoming) {
    items.push({ kind: "blip", state, isDue: false });
  }

  return items;
}
