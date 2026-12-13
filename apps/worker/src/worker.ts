import { formatLocalDate } from "@blips/domain";
import { watch, type FSWatcher } from "node:fs";
import {
  ClaudeBillingGuardError,
  ClaudeCliMoveGenerator,
  type MoveGenerator,
} from "./claude";
import { GitSnapshotter } from "./git-snapshot";
import { VaultStore, type ScanSummary } from "./vault";

export interface WorkerOptions {
  vaultPath: string;
  enableLlm?: boolean;
  lookaheadDays?: number;
  maxMovesPerCycle?: number;
  pollSeconds?: number;
  movesMinutes?: number;
  gitDir?: string;
  moveGenerator?: MoveGenerator;
  logger?: (msg: string) => void;
}

export interface WorkerCycleReport {
  scan: ScanSummary;
  movesGenerated: number;
  movesFailed: number;
  billingGuardTripped: boolean;
  gitCommitted: boolean;
}

export class BlipsWorker {
  readonly store: VaultStore;
  private readonly enableLlm: boolean;
  private readonly lookaheadDays: number;
  private readonly maxMovesPerCycle: number;
  private readonly pollSeconds: number;
  private readonly movesMinutes: number;
  private readonly gitDir?: string;
  private readonly moveGenerator: MoveGenerator;
  private readonly log: (msg: string) => void;

  private gitSnapshotter: GitSnapshotter | null = null;
  private watcher: FSWatcher | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private watchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMovesRunAt = 0;
  private lastTickAt = Date.now();
  private running = false;
  private busy = false;

  constructor(options: WorkerOptions) {
    this.store = new VaultStore(options.vaultPath);
    this.enableLlm = options.enableLlm ?? true;
    this.lookaheadDays = options.lookaheadDays ?? 2;
    this.maxMovesPerCycle = options.maxMovesPerCycle ?? 10;
    this.pollSeconds = Math.max(5, options.pollSeconds ?? 60);
    this.movesMinutes = Math.max(1, options.movesMinutes ?? 60);
    this.gitDir = options.gitDir;
    this.moveGenerator = options.moveGenerator ?? new ClaudeCliMoveGenerator();
    this.log = options.logger ?? ((msg) => console.log(`[blips-worker] ${msg}`));
  }

  private getSnapshotter(): GitSnapshotter | null {
    const enabled = this.gitDir !== undefined || this.store.settings.gitSnapshotsEnabled;
    if (!enabled || !this.gitDir) return null;
    if (!this.gitSnapshotter) {
      this.gitSnapshotter = new GitSnapshotter(this.store.vaultPath, this.gitDir);
    }
    return this.gitSnapshotter;
  }

  async runOnce(options?: { includeMoves?: boolean; today?: string }): Promise<WorkerCycleReport> {
    const today = options?.today ?? formatLocalDate();
    const includeMoves = options?.includeMoves ?? true;

    const scan = await this.store.scan(today);
    let movesGenerated = 0;
    let movesFailed = 0;
    let billingGuardTripped = false;

    if (this.enableLlm && includeMoves) {
      const candidates = this.store.findBlipsNeedingMoves(today, this.lookaheadDays);
      for (const { blip, state } of candidates.slice(0, this.maxMovesPerCycle)) {
        try {
          const moves = await this.moveGenerator.generateMoves({
            blipId: blip.id,
            title: blip.title,
            body: blip.body,
            rejectedMoves: state.rejectedMoves,
            completedMoves: state.completedMoves,
            command: this.store.settings.claudeCommand,
            model: this.store.settings.claudeModel,
          });
          await this.store.recordMovesOffered(blip.id, moves, blip.hash);
          movesGenerated++;
          this.log(`generated ${moves.length} moves for "${blip.title}"`);
        } catch (err) {
          movesFailed++;
          if (err instanceof ClaudeBillingGuardError) {
            billingGuardTripped = true;
            this.log(`billing guard tripped — pausing move generation: ${err.message}`);
            break;
          }
          this.log(
            `move generation failed for "${blip.title}": ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      this.lastMovesRunAt = Date.now();
    }

    let gitCommitted = false;
    const snapshotter = this.getSnapshotter();
    if (snapshotter) {
      try {
        gitCommitted = await snapshotter.snapshot();
        if (gitCommitted) {
          this.log("committed external git snapshot");
        }
      } catch (err) {
        this.log(`git snapshot failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return {
      scan,
      movesGenerated,
      movesFailed,
      billingGuardTripped,
      gitCommitted,
    };
  }

  private async runSafeCycle(includeMoves: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const report = await this.runOnce({ includeMoves });
      if (report.scan.adopted > 0 || report.scan.externalEdits > 0 || report.movesGenerated > 0) {
        this.log(
          `cycle: blips=${report.scan.totalBlips} due=${report.scan.dueBlips} adopted=${report.scan.adopted} edits=${report.scan.externalEdits} moves=${report.movesGenerated}`,
        );
      }
    } catch (err) {
      this.log(`cycle error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.busy = false;
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.lastTickAt = Date.now();

    this.log(`starting on vault: ${this.store.vaultPath}`);
    await this.runSafeCycle(true);

    // Try recursive fs.watch (works natively on macOS and modern Linux kernels);
    // fall back gracefully to polling if the filesystem does not support recursive watch.
    try {
      this.watcher = watch(this.store.vaultPath, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const normalized = String(filename);
        if (
          normalized.startsWith(".obsidian/") ||
          normalized.startsWith(".git/") ||
          normalized.startsWith(".trash/")
        ) {
          return;
        }
        if (this.watchDebounceTimer) clearTimeout(this.watchDebounceTimer);
        this.watchDebounceTimer = setTimeout(() => {
          this.watchDebounceTimer = null;
          // Re-scan vault & generate moves if an active due blip was edited
          void this.runSafeCycle(true);
        }, 2500);
      });
    } catch (err) {
      this.log(
        `recursive fs.watch unavailable (${err instanceof Error ? err.message : String(err)}); using polling every ${this.pollSeconds}s`,
      );
    }

    this.pollTimer = setInterval(() => {
      const now = Date.now();
      const gapMs = now - this.lastTickAt;
      this.lastTickAt = now;

      const wokeFromSleep = gapMs > this.pollSeconds * 2500;
      const movesDue = now - this.lastMovesRunAt >= this.movesMinutes * 60_000;
      if (wokeFromSleep) {
        this.log(`wake detected (${Math.round(gapMs / 1000)}s gap) — running catch-up scan`);
      }
      void this.runSafeCycle(wokeFromSleep || movesDue);
    }, this.pollSeconds * 1000);
  }

  stop(): void {
    this.running = false;
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
      this.watchDebounceTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    this.log("stopped");
  }
}
