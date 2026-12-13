export type IsoDate = string; // YYYY-MM-DD (device local date)
export type IsoTimestamp = string; // ISO-8601 UTC string
export type BlipId = string;
export type DeviceId = string;

export type AfterDueBehavior = "soonest" | "divider" | "stop";

export interface BlipsSettings {
  inboxFolder: string;
  stateFolder: string;
  engagementGapDays: number;
  deferMultiplier: number;
  atticAfterDefers: number;
  afterDue: AfterDueBehavior;
  engageOnViewWithoutSkip: boolean;
  autoDatedStub: boolean;
  showMoveMinutes: boolean;
  claudeCommand: string;
  claudeModel: string;
  gitSnapshotsEnabled: boolean;
}

export const DEFAULT_SETTINGS: BlipsSettings = {
  inboxFolder: "Blips",
  stateFolder: "_blips",
  engagementGapDays: 2,
  deferMultiplier: 2,
  atticAfterDefers: 6,
  afterDue: "soonest",
  engageOnViewWithoutSkip: false,
  autoDatedStub: false,
  showMoveMinutes: false,
  claudeCommand: "claude",
  claudeModel: "sonnet",
  gitSnapshotsEnabled: false,
};

export interface MoveItem {
  id: string;
  text: string;
  source: "llm" | "playbook";
  minutes?: number;
  searchQuery?: string;
}

interface BaseEvent {
  t: IsoTimestamp;
  date: IsoDate;
  dev: DeviceId;
  blip: BlipId;
}

export interface CreatedEvent extends BaseEvent {
  event: "created";
  source?: "user";
}

export interface EngagedEvent extends BaseEvent {
  event: "engaged";
  reason?: "edit" | "todo" | "move" | "view";
  hash?: string;
}

export interface DeferEvent extends BaseEvent {
  event: "defer";
}

export interface RetireEvent extends BaseEvent {
  event: "retire";
}

export interface ReviveEvent extends BaseEvent {
  event: "revive";
}

export interface SeenEvent extends BaseEvent {
  event: "seen";
}

export interface WorkerWriteEvent extends BaseEvent {
  event: "worker-write";
  hash: string;
}

export interface MovesOfferedEvent extends BaseEvent {
  event: "moves-offered";
  moves: MoveItem[];
  contentHash?: string;
}

export interface MoveDoneEvent extends BaseEvent {
  event: "move-done";
  moveId: string;
  moveText: string;
}

export interface MovePutDownEvent extends BaseEvent {
  event: "move-put-down";
  moveId: string;
}

export interface MoveRejectedEvent extends BaseEvent {
  event: "move-rejected";
  moveId: string;
  moveText?: string;
  reason?: string;
}

export type BlipEvent =
  | CreatedEvent
  | EngagedEvent
  | DeferEvent
  | RetireEvent
  | ReviveEvent
  | SeenEvent
  | WorkerWriteEvent
  | MovesOfferedEvent
  | MoveDoneEvent
  | MovePutDownEvent
  | MoveRejectedEvent;

export interface RejectedMoveRecord {
  moveId: string;
  moveText?: string;
  reason?: string;
  date: IsoDate;
}

export interface CompletedMoveRecord {
  moveId: string;
  moveText: string;
  date: IsoDate;
}

export interface BlipState {
  id: BlipId;
  status: "active" | "attic";
  due: IsoDate;
  gap: number;
  deferStreak: number;
  lastSeen: IsoTimestamp | null;
  lastSeenDateByDevice: Record<DeviceId, IsoDate>;
  offeredMoves: MoveItem[];
  offeredMovesContentHash: string | null;
  putDownMovesByDate: Record<string, IsoDate>;
  rejectedMoves: RejectedMoveRecord[];
  completedMoves: CompletedMoveRecord[];
  workerWriteHashes: string[];
  createdAt: IsoTimestamp;
  lastEventAt: IsoTimestamp;
}

export interface MarkdownTodo {
  lineIndex: number;
  rawLine: string;
  text: string;
  checked: boolean;
  indent: string;
}
