import {
  DEFAULT_SETTINGS,
  extractBlipId,
  extractTitle,
  fnv1aHash,
  formatLocalDate,
  generateId,
  parseCheckboxes,
  parseEventLog,
  parseSettings,
  removeBlipId,
  replayEvents,
  resolveConflictFiles,
  schedule,
  serializeEvent,
  setBlipId,
  shouldLogSeenToday,
  toggleCheckboxAtLine,
  type BlipEvent,
  type BlipId,
  type BlipState,
  type BlipsSettings,
  type MarkdownTodo,
  type MoveItem,
} from "@blips/domain";
import { App, normalizePath, TFile } from "obsidian";

const DEVICE_ID_STORAGE_KEY = "blips-device-id-v1";

export interface BlipFileEntry {
  id: BlipId;
  file: TFile;
  duplicates: TFile[];
}

export interface BlipTodoEntry {
  blipId: BlipId;
  file: TFile;
  blipTitle: string;
  todo: MarkdownTodo;
}

type ChangeListener = () => void;

export class BlipsStore {
  readonly app: App;
  readonly deviceId: string;

  settings: BlipsSettings = { ...DEFAULT_SETTINGS };
  states: Map<BlipId, BlipState> = new Map();
  filesByBlipId: Map<BlipId, BlipFileEntry> = new Map();
  blipIdByPath: Map<string, BlipId> = new Map();

  private listeners = new Set<ChangeListener>();
  private suppressedHashesByPath = new Map<string, Set<string>>();
  private lastKnownHashByPath = new Map<string, string>();
  private adoptingPaths = new Set<string>();
  private reloadTimer: number | null = null;

  constructor(app: App) {
    this.app = app;
    this.deviceId = this.getOrCreateDeviceId();
  }

  private getOrCreateDeviceId(): string {
    try {
      const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && existing.trim().length > 0) {
        return existing.trim();
      }
      const platform = navigator.userAgent.toLowerCase().includes("iphone") ||
        navigator.userAgent.toLowerCase().includes("ipad")
        ? "ios"
        : "dev";
      const created = `${platform}-${generateId().slice(-8).toLowerCase()}`;
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
      return created;
    } catch {
      return `dev-${generateId().slice(-8).toLowerCase()}`;
    }
  }

  onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[Blips] listener error:", err);
      }
    }
  }

  get stateFolderPath(): string {
    return normalizePath(this.settings.stateFolder || DEFAULT_SETTINGS.stateFolder);
  }

  get logFolderPath(): string {
    return normalizePath(`${this.stateFolderPath}/log`);
  }

  get settingsFilePath(): string {
    return normalizePath(`${this.stateFolderPath}/settings.json`);
  }

  get ownLogFilePath(): string {
    return normalizePath(`${this.logFolderPath}/${this.deviceId}.jsonl`);
  }

  get inboxFolderPath(): string {
    return normalizePath(this.settings.inboxFolder || DEFAULT_SETTINGS.inboxFolder);
  }

  isStatePath(path: string): boolean {
    const norm = normalizePath(path);
    return norm === this.stateFolderPath || norm.startsWith(`${this.stateFolderPath}/`);
  }

  isInInbox(path: string): boolean {
    const norm = normalizePath(path);
    const inbox = this.inboxFolderPath;
    return norm.startsWith(`${inbox}/`) && norm.endsWith(".md");
  }

  async initialize(): Promise<void> {
    await this.loadSettings();
    await this.ensureFolders();
    await this.reloadLogs();
    await this.rebuildFileIndex();
    await this.adoptInboxFiles();
    this.emitChange();
  }

  private async ensureFolderExists(folderPath: string): Promise<void> {
    const norm = normalizePath(folderPath);
    const exists = await this.app.vault.adapter.exists(norm);
    if (!exists) {
      await this.app.vault.adapter.mkdir(norm);
    }
  }

  private async ensureFolders(): Promise<void> {
    await this.ensureFolderExists(this.stateFolderPath);
    await this.ensureFolderExists(this.logFolderPath);
  }

  async loadSettings(): Promise<void> {
    try {
      const path = this.settingsFilePath;
      if (await this.app.vault.adapter.exists(path)) {
        const raw = await this.app.vault.adapter.read(path);
        this.settings = parseSettings(raw);
      } else {
        this.settings = { ...DEFAULT_SETTINGS };
      }
    } catch (err) {
      console.error("[Blips] Failed to load settings:", err);
      this.settings = { ...DEFAULT_SETTINGS };
    }
  }

  async saveSettings(next: BlipsSettings): Promise<void> {
    this.settings = { ...next };
    await this.ensureFolders();
    await this.app.vault.adapter.write(
      this.settingsFilePath,
      `${JSON.stringify(this.settings, null, 2)}\n`,
    );
    await this.reloadLogs();
    this.emitChange();
  }

  async reloadLogs(): Promise<void> {
    const allEvents: BlipEvent[] = [];
    try {
      if (await this.app.vault.adapter.exists(this.logFolderPath)) {
        const listed = await this.app.vault.adapter.list(this.logFolderPath);
        for (const filePath of listed.files) {
          if (!filePath.endsWith(".jsonl")) continue;
          try {
            const raw = await this.app.vault.adapter.read(filePath);
            const { events } = parseEventLog(raw);
            allEvents.push(...events);
          } catch (err) {
            console.warn(`[Blips] Could not read log ${filePath}:`, err);
          }
        }
      }
    } catch (err) {
      console.error("[Blips] Failed to list logs:", err);
    }

    this.states = replayEvents(allEvents, this.settings);
  }

  scheduleReloadLogs(): void {
    if (this.reloadTimer !== null) {
      window.clearTimeout(this.reloadTimer);
    }
    this.reloadTimer = window.setTimeout(async () => {
      this.reloadTimer = null;
      await this.loadSettings();
      await this.reloadLogs();
      this.emitChange();
    }, 250);
  }

  async appendEvent(event: BlipEvent): Promise<BlipState> {
    await this.ensureFolders();
    const line = serializeEvent(event);
    const logPath = this.ownLogFilePath;

    if (await this.app.vault.adapter.exists(logPath)) {
      await this.app.vault.adapter.append(logPath, line);
    } else {
      await this.app.vault.adapter.write(logPath, line);
    }

    const prev = this.states.get(event.blip);
    const next = schedule(prev, event, this.settings);
    this.states.set(event.blip, next);
    this.emitChange();
    return next;
  }

  private nowMeta(): { t: string; date: string; dev: string } {
    const now = new Date();
    return {
      t: now.toISOString(),
      date: formatLocalDate(now),
      dev: this.deviceId,
    };
  }

  suppressNextWriteHash(path: string, content: string): void {
    const norm = normalizePath(path);
    const hash = fnv1aHash(content);
    let set = this.suppressedHashesByPath.get(norm);
    if (!set) {
      set = new Set();
      this.suppressedHashesByPath.set(norm, set);
    }
    set.add(hash);
    this.lastKnownHashByPath.set(norm, hash);
  }

  async writeFileSuppressed(file: TFile, content: string): Promise<void> {
    this.suppressNextWriteHash(file.path, content);
    await this.app.vault.modify(file, content);
  }

  async rebuildFileIndex(): Promise<void> {
    const grouped = new Map<BlipId, TFile[]>();
    const mdFiles = this.app.vault.getMarkdownFiles();

    for (const file of mdFiles) {
      if (this.isStatePath(file.path)) continue;
      let blipId = this.getCachedBlipId(file);
      if (!blipId) {
        try {
          const content = await this.app.vault.cachedRead(file);
          blipId = extractBlipId(content);
        } catch {
          blipId = null;
        }
      }
      if (blipId) {
        const list = grouped.get(blipId) ?? [];
        list.push(file);
        grouped.set(blipId, list);
      }
    }

    const nextById = new Map<BlipId, BlipFileEntry>();
    const nextByPath = new Map<string, BlipId>();

    for (const [id, files] of grouped.entries()) {
      const resolved = resolveConflictFiles(
        files.map((f) => ({ path: f.path, ctime: f.stat.ctime })),
      );
      if (!resolved) continue;
      const primary = files.find((f) => f.path === resolved.primary)!;
      const duplicates = files.filter((f) => f.path !== resolved.primary);
      nextById.set(id, { id, file: primary, duplicates });
      nextByPath.set(primary.path, id);

      // Ensure any blip discovered from frontmatter has an initial state in memory.
      if (!this.states.has(id)) {
        const fallbackDate = formatLocalDate(new Date(primary.stat.ctime || Date.now()));
        const fallbackIso = new Date(primary.stat.ctime || Date.now()).toISOString();
        this.states.set(
          id,
          schedule(
            undefined,
            {
              t: fallbackIso,
              date: fallbackDate,
              dev: this.deviceId,
              blip: id,
              event: "created",
              source: "user",
            },
            this.settings,
          ),
        );
      }
    }

    this.filesByBlipId = nextById;
    this.blipIdByPath = nextByPath;
  }

  private getCachedBlipId(file: TFile): string | null {
    const cache = this.app.metadataCache.getFileCache(file);
    const val = cache?.frontmatter?.blip;
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === "number") {
      return String(val);
    }
    return null;
  }

  async adoptInboxFiles(): Promise<void> {
    const mdFiles = this.app.vault.getMarkdownFiles();
    for (const file of mdFiles) {
      if (this.isInInbox(file.path) && !this.blipIdByPath.has(file.path)) {
        await this.adoptFileIfNeeded(file);
      }
    }
  }

  async adoptFileIfNeeded(file: TFile): Promise<BlipId | null> {
    if (!file.path.endsWith(".md") || this.isStatePath(file.path)) return null;
    if (this.adoptingPaths.has(file.path)) return null;
    this.adoptingPaths.add(file.path);

    try {
      const content = await this.app.vault.read(file);
      const existing = extractBlipId(content);
      if (existing) {
        if (!this.blipIdByPath.has(file.path)) {
          await this.rebuildFileIndex();
          this.emitChange();
        }
        return existing;
      }

      const id = generateId();
      const updated = setBlipId(content, id);
      await this.writeFileSuppressed(file, updated);
      await this.appendEvent({
        ...this.nowMeta(),
        blip: id,
        event: "created",
        source: "user",
      });
      await this.rebuildFileIndex();
      this.emitChange();
      return id;
    } finally {
      this.adoptingPaths.delete(file.path);
    }
  }

  async createNewBlip(title?: string): Promise<{ file: TFile; blipId: BlipId }> {
    await this.ensureFolderExists(this.inboxFolderPath);
    const cleanTitle = (title ?? "").trim();
    const baseName = cleanTitle
      ? cleanTitle.replace(/[\\/:*?"<>|]/g, "-").slice(0, 80)
      : `blip-${formatLocalDate()}-${generateId().slice(-4).toLowerCase()}`;

    let candidatePath = normalizePath(`${this.inboxFolderPath}/${baseName}.md`);
    let counter = 2;
    while (await this.app.vault.adapter.exists(candidatePath)) {
      candidatePath = normalizePath(`${this.inboxFolderPath}/${baseName}-${counter}.md`);
      counter++;
    }

    const blipId = generateId();
    const initialBody = cleanTitle ? `# ${cleanTitle}\n\n` : "\n";
    const content = setBlipId(initialBody, blipId);

    this.suppressNextWriteHash(candidatePath, content);
    const file = await this.app.vault.create(candidatePath, content);
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "created",
      source: "user",
    });
    await this.rebuildFileIndex();
    this.emitChange();
    return { file, blipId };
  }

  async makeNoteABlip(file: TFile): Promise<BlipId | null> {
    return this.adoptFileIfNeeded(file);
  }

  async stopTrackingBlip(file: TFile): Promise<boolean> {
    const content = await this.app.vault.read(file);
    const existing = extractBlipId(content);
    if (!existing) return false;
    const next = removeBlipId(content);
    await this.writeFileSuppressed(file, next);
    await this.rebuildFileIndex();
    this.emitChange();
    return true;
  }

  async handleFileCreated(file: TFile): Promise<void> {
    if (this.isStatePath(file.path)) {
      this.scheduleReloadLogs();
      return;
    }
    if (!file.path.endsWith(".md")) return;

    if (this.isInInbox(file.path)) {
      await this.adoptFileIfNeeded(file);
      return;
    }

    const content = await this.app.vault.cachedRead(file);
    if (extractBlipId(content)) {
      await this.rebuildFileIndex();
      this.emitChange();
    }
  }

  async handleFileModified(file: TFile): Promise<void> {
    if (this.isStatePath(file.path)) {
      if (file.path !== this.ownLogFilePath) {
        this.scheduleReloadLogs();
      }
      return;
    }
    if (!file.path.endsWith(".md")) return;

    const content = await this.app.vault.read(file);
    const hash = fnv1aHash(content);
    const normPath = normalizePath(file.path);

    const suppressed = this.suppressedHashesByPath.get(normPath);
    if (suppressed && suppressed.has(hash)) {
      suppressed.delete(hash);
      return;
    }

    const prevHash = this.lastKnownHashByPath.get(normPath);
    this.lastKnownHashByPath.set(normPath, hash);

    const fileBlipId = extractBlipId(content);
    const indexedBlipId = this.blipIdByPath.get(file.path);

    if (fileBlipId !== indexedBlipId) {
      await this.rebuildFileIndex();
      if (fileBlipId && !this.states.has(fileBlipId)) {
        await this.appendEvent({
          ...this.nowMeta(),
          blip: fileBlipId,
          event: "created",
          source: "user",
        });
      }
      this.emitChange();
      return;
    }

    if (!fileBlipId) return;

    const state = this.states.get(fileBlipId);
    if (state && state.workerWriteHashes.includes(hash)) {
      return;
    }

    if (prevHash !== hash) {
      await this.appendEvent({
        ...this.nowMeta(),
        blip: fileBlipId,
        event: "engaged",
        reason: "edit",
        hash,
      });
    }
  }

  async handleFileDeleted(file: TFile): Promise<void> {
    if (this.isStatePath(file.path)) {
      this.scheduleReloadLogs();
      return;
    }
    if (this.blipIdByPath.has(file.path)) {
      this.lastKnownHashByPath.delete(normalizePath(file.path));
      await this.rebuildFileIndex();
      this.emitChange();
    }
  }

  async handleFileRenamed(file: TFile, oldPath: string): Promise<void> {
    if (this.isStatePath(file.path) || this.isStatePath(oldPath)) {
      this.scheduleReloadLogs();
      return;
    }
    const oldHash = this.lastKnownHashByPath.get(normalizePath(oldPath));
    if (oldHash) {
      this.lastKnownHashByPath.delete(normalizePath(oldPath));
      this.lastKnownHashByPath.set(normalizePath(file.path), oldHash);
    }

    if (this.isInInbox(file.path) && !this.blipIdByPath.has(oldPath)) {
      await this.adoptFileIfNeeded(file);
      return;
    }

    if (this.blipIdByPath.has(oldPath) || file.path.endsWith(".md")) {
      await this.rebuildFileIndex();
      this.emitChange();
    }
  }

  async deferBlip(blipId: BlipId): Promise<void> {
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "defer",
    });
  }

  async retireBlip(blipId: BlipId): Promise<void> {
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "retire",
    });
  }

  async reviveBlip(blipId: BlipId): Promise<void> {
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "revive",
    });
  }

  async markSeen(blipId: BlipId): Promise<void> {
    const meta = this.nowMeta();
    const state = this.states.get(blipId);
    if (!shouldLogSeenToday(state, this.deviceId, meta.date)) {
      return;
    }
    await this.appendEvent({
      ...meta,
      blip: blipId,
      event: "seen",
    });
  }

  async markEngaged(blipId: BlipId, reason: "edit" | "todo" | "move" | "view"): Promise<void> {
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "engaged",
      reason,
    });
  }

  async toggleTodo(file: TFile, blipId: BlipId, lineIndex: number): Promise<boolean | null> {
    const content = await this.app.vault.read(file);
    const toggled = toggleCheckboxAtLine(content, lineIndex);
    if (!toggled) return null;
    await this.writeFileSuppressed(file, toggled.content);
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "engaged",
      reason: "todo",
      hash: fnv1aHash(toggled.content),
    });
    return toggled.checked;
  }

  async putDownMove(blipId: BlipId, moveId: string): Promise<void> {
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "move-put-down",
      moveId,
    });
  }

  async rejectMove(blipId: BlipId, move: MoveItem, reason?: string): Promise<void> {
    const cleanReason = reason?.trim();
    await this.appendEvent({
      ...this.nowMeta(),
      blip: blipId,
      event: "move-rejected",
      moveId: move.id,
      moveText: move.text,
      reason: cleanReason && cleanReason.length > 0 ? cleanReason : undefined,
    });
  }

  async recordMoveDone(blipId: BlipId, move: MoveItem): Promise<void> {
    const meta = this.nowMeta();
    await this.appendEvent({
      ...meta,
      blip: blipId,
      event: "move-done",
      moveId: move.id,
      moveText: move.text,
    });
    await this.appendEvent({
      ...meta,
      blip: blipId,
      event: "engaged",
      reason: "move",
    });
  }

  async collectOpenTodos(): Promise<BlipTodoEntry[]> {
    const results: BlipTodoEntry[] = [];
    for (const [blipId, entry] of this.filesByBlipId.entries()) {
      const state = this.states.get(blipId);
      if (state && state.status === "attic") continue;
      try {
        const content = await this.app.vault.cachedRead(entry.file);
        const todos = parseCheckboxes(content).filter((t) => !t.checked);
        if (todos.length === 0) continue;
        const title = extractTitle(content, entry.file.basename);
        for (const todo of todos) {
          results.push({ blipId, file: entry.file, blipTitle: title, todo });
        }
      } catch {
        // Ignore unreadable file
      }
    }
    return results;
  }
}
