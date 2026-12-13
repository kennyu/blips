import { isValidIsoDate } from "./dates";
import { schedule } from "./schedule";
import {
  DEFAULT_SETTINGS,
  type AfterDueBehavior,
  type BlipEvent,
  type BlipState,
  type BlipsSettings,
  type MoveItem,
} from "./types";

const VALID_EVENT_TYPES = new Set<BlipEvent["event"]>([
  "created",
  "engaged",
  "defer",
  "retire",
  "revive",
  "seen",
  "worker-write",
  "moves-offered",
  "move-done",
  "move-put-down",
  "move-rejected",
]);

export interface LogParseError {
  line: number;
  raw: string;
  error: string;
}

export interface LogParseResult {
  events: BlipEvent[];
  errors: LogParseError[];
}

function isMoveItem(value: unknown): value is MoveItem {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.id !== "string" || obj.id.length === 0) return false;
  if (typeof obj.text !== "string" || obj.text.length === 0) return false;
  if (obj.source !== "llm" && obj.source !== "playbook") return false;
  if (obj.minutes !== undefined && (typeof obj.minutes !== "number" || !Number.isFinite(obj.minutes))) {
    return false;
  }
  if (obj.searchQuery !== undefined && typeof obj.searchQuery !== "string") {
    return false;
  }
  return true;
}

export function isValidEvent(value: unknown): value is BlipEvent {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.t !== "string" || obj.t.length === 0) return false;
  if (typeof obj.date !== "string" || !isValidIsoDate(obj.date)) return false;
  if (typeof obj.dev !== "string" || obj.dev.length === 0) return false;
  if (typeof obj.blip !== "string" || obj.blip.length === 0) return false;
  if (typeof obj.event !== "string" || !VALID_EVENT_TYPES.has(obj.event as BlipEvent["event"])) {
    return false;
  }

  switch (obj.event) {
    case "worker-write":
      return typeof obj.hash === "string" && obj.hash.length > 0;
    case "moves-offered":
      return Array.isArray(obj.moves) && obj.moves.every(isMoveItem);
    case "move-done":
      return typeof obj.moveId === "string" && typeof obj.moveText === "string";
    case "move-put-down":
    case "move-rejected":
      return typeof obj.moveId === "string";
    default:
      return true;
  }
}

export function parseEventLog(jsonl: string): LogParseResult {
  const events: BlipEvent[] = [];
  const errors: LogParseError[] = [];
  const lines = jsonl.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.trim();
    if (raw.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isValidEvent(parsed)) {
        errors.push({ line: i + 1, raw, error: "Invalid BlipEvent shape" });
        continue;
      }
      events.push(parsed);
    } catch (err) {
      errors.push({
        line: i + 1,
        raw,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { events, errors };
}

export function serializeEvent(event: BlipEvent): string {
  return `${JSON.stringify(event)}\n`;
}

export function sortEvents(events: readonly BlipEvent[]): BlipEvent[] {
  return [...events].sort((a, b) => {
    if (a.t !== b.t) return a.t < b.t ? -1 : 1;
    if (a.dev !== b.dev) return a.dev < b.dev ? -1 : 1;
    if (a.blip !== b.blip) return a.blip < b.blip ? -1 : 1;
    if (a.event !== b.event) return a.event < b.event ? -1 : 1;
    return 0;
  });
}

export function replayEvents(
  events: readonly BlipEvent[],
  settings?: Partial<BlipsSettings>,
): Map<string, BlipState> {
  const ordered = sortEvents(events);
  const states = new Map<string, BlipState>();
  for (const event of ordered) {
    const prev = states.get(event.blip);
    states.set(event.blip, schedule(prev, event, settings));
  }
  return states;
}

const VALID_AFTER_DUE = new Set<AfterDueBehavior>(["soonest", "divider", "stop"]);

export function parseSettings(raw: string | null | undefined): BlipsSettings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed !== "object" || parsed === null) {
      return { ...DEFAULT_SETTINGS };
    }
    return {
      inboxFolder:
        typeof parsed.inboxFolder === "string" && parsed.inboxFolder.trim().length > 0
          ? parsed.inboxFolder.trim()
          : DEFAULT_SETTINGS.inboxFolder,
      stateFolder:
        typeof parsed.stateFolder === "string" && parsed.stateFolder.trim().length > 0
          ? parsed.stateFolder.trim()
          : DEFAULT_SETTINGS.stateFolder,
      engagementGapDays:
        typeof parsed.engagementGapDays === "number" && parsed.engagementGapDays >= 1
          ? Math.floor(parsed.engagementGapDays)
          : DEFAULT_SETTINGS.engagementGapDays,
      deferMultiplier:
        typeof parsed.deferMultiplier === "number" && parsed.deferMultiplier >= 1
          ? parsed.deferMultiplier
          : DEFAULT_SETTINGS.deferMultiplier,
      atticAfterDefers:
        typeof parsed.atticAfterDefers === "number" && parsed.atticAfterDefers >= 1
          ? Math.floor(parsed.atticAfterDefers)
          : DEFAULT_SETTINGS.atticAfterDefers,
      afterDue:
        typeof parsed.afterDue === "string" && VALID_AFTER_DUE.has(parsed.afterDue as AfterDueBehavior)
          ? (parsed.afterDue as AfterDueBehavior)
          : DEFAULT_SETTINGS.afterDue,
      engageOnViewWithoutSkip:
        typeof parsed.engageOnViewWithoutSkip === "boolean"
          ? parsed.engageOnViewWithoutSkip
          : DEFAULT_SETTINGS.engageOnViewWithoutSkip,
      autoDatedStub:
        typeof parsed.autoDatedStub === "boolean"
          ? parsed.autoDatedStub
          : DEFAULT_SETTINGS.autoDatedStub,
      showMoveMinutes:
        typeof parsed.showMoveMinutes === "boolean"
          ? parsed.showMoveMinutes
          : DEFAULT_SETTINGS.showMoveMinutes,
      claudeCommand:
        typeof parsed.claudeCommand === "string" && parsed.claudeCommand.trim().length > 0
          ? parsed.claudeCommand.trim()
          : DEFAULT_SETTINGS.claudeCommand,
      claudeModel:
        typeof parsed.claudeModel === "string" && parsed.claudeModel.trim().length > 0
          ? parsed.claudeModel.trim()
          : DEFAULT_SETTINGS.claudeModel,
      gitSnapshotsEnabled:
        typeof parsed.gitSnapshotsEnabled === "boolean"
          ? parsed.gitSnapshotsEnabled
          : DEFAULT_SETTINGS.gitSnapshotsEnabled,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
