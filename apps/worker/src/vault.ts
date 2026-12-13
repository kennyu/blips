import {
  addDays,
  DEFAULT_SETTINGS,
  extractBlipId,
  extractTitle,
  fnv1aHash,
  formatLocalDate,
  generateId,
  isDueOnOrBefore,
  parseEventLog,
  parseSettings,
  replayEvents,
  resolveConflictFiles,
  schedule,
  serializeEvent,
  setBlipId,
  stripFrontmatter,
  type BlipEvent,
  type BlipId,
  type BlipState,
  type BlipsSettings,
  type IsoDate,
  type MoveItem,
} from "@blips/domain";
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";

const WORKER_DEVICE_ID = "worker";
const IGNORED_DIRS = new Set([".git", ".obsidian", ".trash", "node_modules"]);

export interface ScannedBlipFile {
  id: BlipId;
  absPath: string;
  relPath: string;
  title: string;
  content: string;
  body: string;
  hash: string;
  ctimeMs: number;
  mtimeMs: number;
  duplicates: string[];
}

export interface ScanSummary {
  adopted: number;
  externalEdits: number;
  totalBlips: number;
  activeBlips: number;
  atticBlips: number;
  dueBlips: number;
}

function toPosix(p: string): string {
  return sep === "/" ? p : p.split(sep).join("/");
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export class VaultStore {
  readonly vaultPath: string;
  settings: BlipsSettings = { ...DEFAULT_SETTINGS };
  states: Map<BlipId, BlipState> = new Map();
  blips: Map<BlipId, ScannedBlipFile> = new Map();

  // Tracks last seen hash per relPath within this process run to detect external edits.
  private knownHashes = new Map<string, string>();
  private initializedHashes = false;

  constructor(vaultPath: string) {
    this.vaultPath = vaultPath;
  }

  get stateDirPath(): string {
    return join(this.vaultPath, this.settings.stateFolder || DEFAULT_SETTINGS.stateFolder);
  }

  get logDirPath(): string {
    return join(this.stateDirPath, "log");
  }

  get settingsPath(): string {
    return join(this.stateDirPath, "settings.json");
  }

  get workerLogPath(): string {
    return join(this.logDirPath, `${WORKER_DEVICE_ID}.jsonl`);
  }

  private get inboxPrefix(): string {
    const clean = (this.settings.inboxFolder || DEFAULT_SETTINGS.inboxFolder)
      .replace(/^\/+|\/+$/g, "");
    return `${clean}/`;
  }

  private isInInbox(relPath: string): boolean {
    return relPath.startsWith(this.inboxPrefix) && relPath.endsWith(".md");
  }

  async ensureStateDirs(): Promise<void> {
    await mkdir(this.logDirPath, { recursive: true });
  }

  async loadSettings(): Promise<BlipsSettings> {
    if (await pathExists(this.settingsPath)) {
      const raw = await readFile(this.settingsPath, "utf8");
      this.settings = parseSettings(raw);
    } else {
      this.settings = { ...DEFAULT_SETTINGS };
    }
    return this.settings;
  }

  async reloadLogs(): Promise<Map<BlipId, BlipState>> {
    const allEvents: BlipEvent[] = [];
    if (await pathExists(this.logDirPath)) {
      const entries = await readdir(this.logDirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const filePath = join(this.logDirPath, entry.name);
        try {
          const raw = await readFile(filePath, "utf8");
          const { events } = parseEventLog(raw);
          allEvents.push(...events);
        } catch (err) {
          console.warn(`[blips-worker] failed reading ${filePath}:`, err);
        }
      }
    }
    this.states = replayEvents(allEvents, this.settings);
    return this.states;
  }

  async appendWorkerEvent(event: BlipEvent): Promise<BlipState> {
    await this.ensureStateDirs();
    const line = serializeEvent(event);
    await appendFile(this.workerLogPath, line, "utf8");
    const prev = this.states.get(event.blip);
    const next = schedule(prev, event, this.settings);
    this.states.set(event.blip, next);
    return next;
  }

  private async walkMarkdownFiles(dir: string, out: string[] = []): Promise<string[]> {
    const stateFolderName = (this.settings.stateFolder || DEFAULT_SETTINGS.stateFolder)
      .replace(/^\/+|\/+$/g, "");
    const entries = await readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || entry.name === stateFolderName) continue;
        await this.walkMarkdownFiles(join(dir, entry.name), out);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(join(dir, entry.name));
      }
    }
    return out;
  }

  async scan(today: IsoDate = formatLocalDate()): Promise<ScanSummary> {
    await this.loadSettings();
    await this.reloadLogs();

    const mdPaths = await this.walkMarkdownFiles(this.vaultPath);
    let adopted = 0;
    let externalEdits = 0;

    interface RawFile {
      id: BlipId;
      absPath: string;
      relPath: string;
      content: string;
      hash: string;
      ctimeMs: number;
      mtimeMs: number;
    }

    const grouped = new Map<BlipId, RawFile[]>();

    for (const absPath of mdPaths) {
      const relPath = toPosix(relative(this.vaultPath, absPath));
      let content = await readFile(absPath, "utf8");
      let fileStat = await stat(absPath);
      let blipId = extractBlipId(content);

      // Auto-adopt new .md files inside Blips/
      if (!blipId && this.isInInbox(relPath)) {
        const newId = generateId();
        const updated = setBlipId(content, newId);
        const updatedHash = fnv1aHash(updated);
        const now = new Date();
        const nowIso = now.toISOString();
        const nowDate = formatLocalDate(now);

        // Log worker-write hash BEFORE writing so neither plugin nor worker counts adoption as engagement.
        await this.appendWorkerEvent({
          t: nowIso,
          date: nowDate,
          dev: WORKER_DEVICE_ID,
          blip: newId,
          event: "worker-write",
          hash: updatedHash,
        });
        await writeFile(absPath, updated, "utf8");
        await this.appendWorkerEvent({
          t: nowIso,
          date: nowDate,
          dev: WORKER_DEVICE_ID,
          blip: newId,
          event: "created",
          source: "user",
        });

        content = updated;
        fileStat = await stat(absPath);
        blipId = newId;
        this.knownHashes.set(relPath, updatedHash);
        adopted++;
      }

      if (!blipId) continue;

      const hash = fnv1aHash(content);
      const list = grouped.get(blipId) ?? [];
      list.push({
        id: blipId,
        absPath,
        relPath,
        content,
        hash,
        ctimeMs: fileStat.ctimeMs,
        mtimeMs: fileStat.mtimeMs,
      });
      grouped.set(blipId, list);
    }

    const nextBlips = new Map<BlipId, ScannedBlipFile>();

    for (const [id, files] of grouped.entries()) {
      const resolved = resolveConflictFiles(
        files.map((f) => ({ path: f.relPath, ctime: f.ctimeMs })),
      );
      if (!resolved) continue;

      const primary = files.find((f) => f.relPath === resolved.primary)!;
      const body = stripFrontmatter(primary.content).trim();
      const title = extractTitle(primary.content, basename(primary.relPath));

      nextBlips.set(id, {
        id,
        absPath: primary.absPath,
        relPath: primary.relPath,
        title,
        content: primary.content,
        body,
        hash: primary.hash,
        ctimeMs: primary.ctimeMs,
        mtimeMs: primary.mtimeMs,
        duplicates: resolved.duplicates,
      });

      // Ensure manually-added frontmatter blip gets a created event
      let state = this.states.get(id);
      if (!state) {
        const ctimeDate = new Date(primary.ctimeMs || Date.now());
        state = await this.appendWorkerEvent({
          t: ctimeDate.toISOString(),
          date: formatLocalDate(ctimeDate),
          dev: WORKER_DEVICE_ID,
          blip: id,
          event: "created",
          source: "user",
        });
      }

      // Detect external edits (after baseline hashes are initialized)
      const prevHash = this.knownHashes.get(primary.relPath);
      this.knownHashes.set(primary.relPath, primary.hash);

      if (
        this.initializedHashes &&
        prevHash !== undefined &&
        prevHash !== primary.hash &&
        !state.workerWriteHashes.includes(primary.hash)
      ) {
        const mtimeDate = new Date(primary.mtimeMs || Date.now());
        await this.appendWorkerEvent({
          t: mtimeDate.toISOString(),
          date: formatLocalDate(mtimeDate),
          dev: WORKER_DEVICE_ID,
          blip: id,
          event: "engaged",
          reason: "edit",
          hash: primary.hash,
        });
        externalEdits++;
      }
    }

    this.blips = nextBlips;
    this.initializedHashes = true;

    let activeBlips = 0;
    let atticBlips = 0;
    let dueBlips = 0;
    for (const id of this.blips.keys()) {
      const st = this.states.get(id);
      if (!st) continue;
      if (st.status === "attic") {
        atticBlips++;
      } else {
        activeBlips++;
        if (isDueOnOrBefore(st.due, today)) {
          dueBlips++;
        }
      }
    }

    return {
      adopted,
      externalEdits,
      totalBlips: this.blips.size,
      activeBlips,
      atticBlips,
      dueBlips,
    };
  }

  /**
   * Returns active blips due within `lookaheadDays` that have no LLM moves yet
   * or whose content changed since the last `moves-offered` event.
   */
  findBlipsNeedingMoves(
    today: IsoDate = formatLocalDate(),
    lookaheadDays: number = 2,
  ): Array<{ blip: ScannedBlipFile; state: BlipState }> {
    const horizon = addDays(today, Math.max(0, lookaheadDays));
    const candidates: Array<{ blip: ScannedBlipFile; state: BlipState }> = [];

    for (const [id, blip] of this.blips.entries()) {
      const state = this.states.get(id);
      if (!state || state.status !== "active") continue;
      if (!isDueOnOrBefore(state.due, horizon)) continue;
      if (blip.body.length === 0) continue;

      const hasFreshMoves =
        state.offeredMoves.length > 0 && state.offeredMovesContentHash === blip.hash;
      if (!hasFreshMoves) {
        candidates.push({ blip, state });
      }
    }

    candidates.sort((a, b) => (a.state.due < b.state.due ? -1 : a.state.due > b.state.due ? 1 : 0));
    return candidates;
  }

  async recordMovesOffered(
    blipId: BlipId,
    moves: MoveItem[],
    contentHash: string,
  ): Promise<void> {
    const now = new Date();
    await this.appendWorkerEvent({
      t: now.toISOString(),
      date: formatLocalDate(now),
      dev: WORKER_DEVICE_ID,
      blip: blipId,
      event: "moves-offered",
      moves,
      contentHash,
    });
  }
}
