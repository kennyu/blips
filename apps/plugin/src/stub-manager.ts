import {
  cleanupUnusedStub,
  formatLocalDate,
  insertDatedStub,
  insertMoveStub,
  type BlipId,
  type MoveItem,
} from "@blips/domain";
import { App, MarkdownView, TFile } from "obsidian";
import type { BlipsStore } from "./store";

interface PendingStub {
  path: string;
  blipId: BlipId;
  stub: string;
  move?: MoveItem;
}

export class StubManager {
  private readonly app: App;
  private readonly store: BlipsStore;
  private pending = new Map<string, PendingStub>();

  constructor(app: App, store: BlipsStore) {
    this.app = app;
    this.store = store;
  }

  async openBlipWithStub(file: TFile, blipId: BlipId, move?: MoveItem): Promise<void> {
    const today = formatLocalDate();
    const content = await this.app.vault.read(file);

    const shouldInsertStub = move !== undefined || this.store.settings.autoDatedStub;
    if (shouldInsertStub) {
      const inserted = move
        ? insertMoveStub(content, today, move.text)
        : insertDatedStub(content, today);

      if (inserted.stub !== null) {
        await this.store.writeFileSuppressed(file, inserted.content);
        this.pending.set(file.path, {
          path: file.path,
          blipId,
          stub: inserted.stub,
          move,
        });
      }
    }

    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { active: true });

    // Place cursor at the very end of the document (works on desktop & mobile).
    window.setTimeout(() => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || view.file?.path !== file.path) return;
      const editor = view.editor;
      const lastLine = Math.max(0, editor.lineCount() - 1);
      const lastCh = editor.getLine(lastLine).length;
      editor.setCursor({ line: lastLine, ch: lastCh });
      editor.focus();
    }, 60);
  }

  async handleActiveLeafChange(): Promise<void> {
    if (this.pending.size === 0) return;

    const activeFile = this.app.workspace.getActiveFile();
    const activePath = activeFile?.path ?? null;

    for (const [path, entry] of [...this.pending.entries()]) {
      if (path === activePath) continue;
      await this.finalizeStub(entry);
    }
  }

  async cleanupAll(): Promise<void> {
    for (const entry of [...this.pending.values()]) {
      await this.finalizeStub(entry);
    }
  }

  private async finalizeStub(entry: PendingStub): Promise<void> {
    this.pending.delete(entry.path);

    const abstractFile = this.app.vault.getAbstractFileByPath(entry.path);
    if (!(abstractFile instanceof TFile)) return;

    try {
      const content = await this.app.vault.read(abstractFile);
      const result = cleanupUnusedStub(content, entry.stub);
      if (result.removed) {
        await this.store.writeFileSuppressed(abstractFile, result.content);
      } else if (result.userTyped && entry.move) {
        await this.store.recordMoveDone(entry.blipId, entry.move);
      }
    } catch (err) {
      console.warn("[Blips] Failed to finalize stub:", err);
    }
  }
}
