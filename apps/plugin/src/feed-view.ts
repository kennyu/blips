import {
  buildFeed,
  buildMoveSearchUrl,
  extractTitle,
  formatLocalDate,
  getActiveMovesForBlip,
  parseCheckboxes,
  stripFrontmatter,
  type BlipId,
  type BlipState,
  type ConflictCopyInfo,
  type FeedItem,
  type MoveItem,
} from "@blips/domain";
import {
  ItemView,
  MarkdownRenderer,
  Menu,
  Notice,
  TFile,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";
import { NewBlipModal, RejectMoveModal } from "./modals";
import type { BlipsStore } from "./store";
import type { StubManager } from "./stub-manager";

export const BLIPS_FEED_VIEW_TYPE = "blips-feed-view";

const VIEW_ENGAGE_DWELL_MS = 1200;

export class BlipsFeedView extends ItemView {
  private readonly store: BlipsStore;
  private readonly stubManager: StubManager;
  private readonly openBrowse: () => Promise<void>;

  private unsubscribeStore: (() => void) | null = null;
  private observer: IntersectionObserver | null = null;
  private scrollerEl: HTMLElement | null = null;
  private cardEls: HTMLElement[] = [];
  private feedItems: FeedItem[] = [];

  private activeIndex = 0;
  private activeCardShownAt = 0;
  private activeCardId: BlipId | null = null;
  private activeCardWasDue = false;
  private explicitlyActedIds = new Set<BlipId>();
  private expandedTrayIds = new Set<BlipId>();
  private expandedNoteIds = new Set<BlipId>();
  private isRendering = false;

  constructor(
    leaf: WorkspaceLeaf,
    store: BlipsStore,
    stubManager: StubManager,
    openBrowse: () => Promise<void>,
  ) {
    super(leaf);
    this.store = store;
    this.stubManager = stubManager;
    this.openBrowse = openBrowse;
  }

  getViewType(): string {
    return BLIPS_FEED_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Blips";
  }

  getIcon(): string {
    return "sparkles";
  }

  async onOpen(): Promise<void> {
    this.unsubscribeStore = this.store.onChange(() => {
      // Avoid rebuilding if user only toggled something small while scrolling unless needed
      void this.renderFeed(true);
    });

    this.registerDomEvent(this.containerEl, "keydown", (e: KeyboardEvent) => {
      this.handleKeydown(e);
    });

    await this.renderFeed(false);
  }

  async onClose(): Promise<void> {
    this.disconnectObserver();
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }
  }

  private disconnectObserver(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  private handleKeydown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
      return;
    }

    if (e.key === "j" || e.key === "ArrowDown") {
      e.preventDefault();
      this.scrollToCard(Math.min(this.cardEls.length - 1, this.activeIndex + 1));
    } else if (e.key === "k" || e.key === "ArrowUp") {
      e.preventDefault();
      this.scrollToCard(Math.max(0, this.activeIndex - 1));
    } else if (e.key === "e") {
      const current = this.getActiveBlipItem();
      if (current) {
        e.preventDefault();
        const entry = this.store.filesByBlipId.get(current.state.id);
        if (entry) {
          this.explicitlyActedIds.add(current.state.id);
          void this.stubManager.openBlipWithStub(entry.file, current.state.id);
        }
      }
    } else if (e.key === "d") {
      const current = this.getActiveBlipItem();
      if (current) {
        e.preventDefault();
        void this.handleDefer(current.state.id);
      }
    } else if (e.key === "n") {
      e.preventDefault();
      this.openNewBlipModal();
    }
  }

  private getActiveBlipItem(): { state: BlipState; isDue: boolean } | null {
    const item = this.feedItems[this.activeIndex];
    if (item && item.kind === "blip") return item;
    return null;
  }

  private scrollToCard(index: number): void {
    const el = this.cardEls[index];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  private openNewBlipModal(): void {
    new NewBlipModal(this.app, (title) => {
      void (async () => {
        const { file, blipId } = await this.store.createNewBlip(title);
        await this.stubManager.openBlipWithStub(file, blipId);
      })();
    }).open();
  }

  async renderFeed(preserveScroll: boolean): Promise<void> {
    if (this.isRendering) return;
    this.isRendering = true;

    try {
      const prevAnchorBlipId = preserveScroll ? this.activeCardId : null;
      this.disconnectObserver();

      const root = this.contentEl;
      root.empty();
      root.addClass("blips-feed-root");
      root.setAttr("tabindex", "0");

      // Minimal top bar — no overdue counts, badges, or streaks (§4)
      const header = root.createDiv({ cls: "blips-topbar" });
      header.createDiv({ cls: "blips-topbar-title", text: "Blips" });
      const actions = header.createDiv({ cls: "blips-topbar-actions" });

      const browseBtn = actions.createEl("button", {
        cls: "blips-icon-btn",
        attr: { "aria-label": "Browse blips & todos", title: "Browse" },
      });
      setIcon(browseBtn, "list");
      browseBtn.createSpan({ text: "Browse" });
      browseBtn.addEventListener("click", () => {
        void this.openBrowse();
      });

      const addBtn = actions.createEl("button", {
        cls: "blips-icon-btn blips-primary-btn",
        attr: { "aria-label": "New blip", title: "New blip (n)" },
      });
      setIcon(addBtn, "plus");
      addBtn.addEventListener("click", () => this.openNewBlipModal());

      const today = formatLocalDate();
      const existingIds = new Set(this.store.filesByBlipId.keys());
      const conflicts: ConflictCopyInfo[] = [];
      for (const entry of this.store.filesByBlipId.values()) {
        if (entry.duplicates.length > 0) {
          conflicts.push({
            blipId: entry.id,
            primaryPath: entry.file.path,
            duplicatePaths: entry.duplicates.map((f) => f.path),
          });
        }
      }
      this.feedItems = buildFeed(
        this.store.states,
        existingIds,
        today,
        this.store.settings,
        conflicts,
      );

      const scroller = root.createDiv({ cls: "blips-feed-scroller" });
      this.scrollerEl = scroller;
      this.cardEls = [];

      if (this.feedItems.length === 0) {
        const empty = scroller.createDiv({ cls: "blips-empty-state" });
        empty.createEl("h2", { text: "Nothing in the feed yet" });
        empty.createEl("p", {
          text: `Tap + to capture a blip, or add any note inside ${this.store.settings.inboxFolder}/.`,
        });
        const cta = empty.createEl("button", {
          cls: "blips-btn blips-primary-btn",
          text: "Create your first blip",
        });
        cta.addEventListener("click", () => this.openNewBlipModal());
        return;
      }

      for (let i = 0; i < this.feedItems.length; i++) {
        const item = this.feedItems[i]!;
        if (item.kind === "conflict") {
          const conflictCard = this.renderConflictCard(scroller, item.conflict, i);
          this.cardEls.push(conflictCard);
          continue;
        }
        if (item.kind === "divider") {
          const dividerCard = scroller.createDiv({ cls: "blips-card blips-divider-card" });
          dividerCard.dataset.index = String(i);
          const inner = dividerCard.createDiv({ cls: "blips-divider-inner" });
          inner.createEl("div", { cls: "blips-divider-label", text: item.label });
          inner.createEl("div", {
            cls: "blips-divider-sub",
            text: "Keep scrolling for what's coming up next.",
          });
          this.cardEls.push(dividerCard);
          continue;
        }

        const entry = this.store.filesByBlipId.get(item.state.id);
        if (!entry) continue;

        const card = await this.renderBlipCard(scroller, item.state, item.isDue, entry.file, today, i);
        this.cardEls.push(card);
      }

      this.setupObserver();

      if (prevAnchorBlipId) {
        const anchorIdx = this.feedItems.findIndex(
          (i) => i.kind === "blip" && i.state.id === prevAnchorBlipId,
        );
        if (anchorIdx >= 0 && this.cardEls[anchorIdx]) {
          this.cardEls[anchorIdx]!.scrollIntoView({ behavior: "instant", block: "start" });
          this.activeIndex = anchorIdx;
        }
      }
    } finally {
      this.isRendering = false;
    }
  }

  private renderConflictCard(
    parent: HTMLElement,
    conflict: ConflictCopyInfo,
    index: number,
  ): HTMLElement {
    const card = parent.createDiv({ cls: "blips-card blips-conflict-card" });
    card.dataset.index = String(index);

    const box = card.createDiv({ cls: "blips-conflict-box" });
    box.createEl("h2", { text: "Two copies of this blip" });
    box.createEl("p", {
      cls: "blips-conflict-desc",
      text: "Sync created a duplicate file with the same blip ID. Open both files to merge any changes, then delete the extra copy.",
    });

    const list = box.createDiv({ cls: "blips-conflict-files" });
    const allPaths = [
      { label: "Original (keeps schedule)", path: conflict.primaryPath },
      ...conflict.duplicatePaths.map((p) => ({ label: "Conflict copy", path: p })),
    ];

    for (const item of allPaths) {
      const row = list.createDiv({ cls: "blips-conflict-row" });
      const meta = row.createDiv({ cls: "blips-conflict-meta" });
      meta.createDiv({ cls: "blips-conflict-label", text: item.label });
      meta.createDiv({ cls: "blips-conflict-path", text: item.path });

      const openBtn = row.createEl("button", {
        cls: "blips-btn blips-btn-sm",
        text: "Open",
      });
      openBtn.addEventListener("click", () => {
        const target = this.app.vault.getAbstractFileByPath(item.path);
        if (target instanceof TFile) {
          void this.app.workspace.getLeaf(false).openFile(target, { active: true });
        }
      });
    }

    const openBothBtn = box.createEl("button", {
      cls: "blips-btn blips-primary-btn",
      text: "Open both files",
    });
    openBothBtn.addEventListener("click", () => {
      const primary = this.app.vault.getAbstractFileByPath(conflict.primaryPath);
      const dupPath = conflict.duplicatePaths[0];
      const dup = dupPath ? this.app.vault.getAbstractFileByPath(dupPath) : null;
      if (primary instanceof TFile) {
        void this.app.workspace.getLeaf(false).openFile(primary, { active: true });
      }
      if (dup instanceof TFile) {
        void this.app.workspace.getLeaf("split").openFile(dup, { active: false });
      }
    });

    return card;
  }

  private async renderBlipCard(
    parent: HTMLElement,
    state: BlipState,
    isDue: boolean,
    file: TFile,
    today: string,
    index: number,
  ): Promise<HTMLElement> {
    const card = parent.createDiv({ cls: "blips-card" });
    card.dataset.index = String(index);
    card.dataset.blipId = state.id;
    card.dataset.isDue = isDue ? "1" : "0";

    const content = await this.app.vault.cachedRead(file);
    const title = extractTitle(content, file.basename);
    const bodyMd = stripFrontmatter(content).trim();
    const checkboxes = parseCheckboxes(content);

    // Card header
    const header = card.createDiv({ cls: "blips-card-header" });
    const titleWrap = header.createDiv({ cls: "blips-card-title-wrap" });
    titleWrap.createDiv({ cls: "blips-card-title", text: title });
    const folder = file.parent?.path ?? "";
    if (folder && folder !== "/") {
      titleWrap.createDiv({ cls: "blips-card-path", text: folder });
    }

    const menuBtn = header.createEl("button", {
      cls: "blips-icon-btn blips-card-overflow",
      attr: { "aria-label": "More actions" },
    });
    setIcon(menuBtn, "more-horizontal");
    menuBtn.addEventListener("click", (evt) => {
      evt.stopPropagation();
      const menu = new Menu();
      menu.addItem((item) =>
        item
          .setTitle("Open note (no stub)")
          .setIcon("file-text")
          .onClick(() => {
            this.explicitlyActedIds.add(state.id);
            void this.app.workspace.getLeaf(false).openFile(file, { active: true });
          }),
      );
      menu.addItem((item) =>
        item
          .setTitle("Retire to attic")
          .setIcon("archive")
          .onClick(() => {
            void this.handleRetire(state.id);
          }),
      );
      menu.showAtMouseEvent(evt);
    });

    // Card rendered markdown body
    const bodyWrap = card.createDiv({ cls: "blips-card-body-wrap" });
    const isExpanded = this.expandedNoteIds.has(state.id);
    const bodyEl = bodyWrap.createDiv({
      cls: `blips-card-body markdown-rendered ${isExpanded ? "is-expanded" : ""}`,
    });

    if (bodyMd.length > 0) {
      await MarkdownRenderer.render(this.app, bodyMd, bodyEl, file.path, this);
    } else {
      bodyEl.createDiv({ cls: "blips-card-empty-body", text: "Tap to add your first note…" });
    }

    // Wire inline tap-to-tick checkboxes directly on the Feed card (Option B)
    const renderedCheckboxes = bodyEl.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"].task-list-item-checkbox',
    );
    renderedCheckboxes.forEach((checkboxEl, cbIdx) => {
      const parsedTodo = checkboxes[cbIdx];
      if (!parsedTodo) return;
      checkboxEl.disabled = false;
      checkboxEl.checked = parsedTodo.checked;
      checkboxEl.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.explicitlyActedIds.add(state.id);
        void this.store.toggleTodo(file, state.id, parsedTodo.lineIndex);
      });
    });

    // Tap anywhere on the card body (except links, checkboxes, buttons) to edit with dated stub
    bodyEl.addEventListener("click", (evt) => {
      const target = evt.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("a, input, button")) return;
      this.explicitlyActedIds.add(state.id);
      void this.stubManager.openBlipWithStub(file, state.id);
    });

    // Expand toggle for long notes
    if (bodyMd.length > 550 || bodyMd.split("\n").length > 14) {
      const expandBtn = bodyWrap.createEl("button", {
        cls: "blips-expand-btn",
        text: isExpanded ? "Show less" : "Expand",
      });
      expandBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        if (this.expandedNoteIds.has(state.id)) {
          this.expandedNoteIds.delete(state.id);
          bodyEl.removeClass("is-expanded");
          expandBtn.setText("Expand");
        } else {
          this.expandedNoteIds.add(state.id);
          bodyEl.addClass("is-expanded");
          expandBtn.setText("Show less");
        }
      });
    }

    // Moves peek line + expandable tray (§5a, duration hidden by default)
    const moves = getActiveMovesForBlip(state, today, 3);
    if (moves.length > 0) {
      this.renderMovesSection(card, state, file, moves);
    }

    // Bottom action bar
    const footer = card.createDiv({ cls: "blips-card-footer" });
    const editBtn = footer.createEl("button", {
      cls: "blips-btn blips-edit-btn",
      text: "Edit",
    });
    editBtn.addEventListener("click", () => {
      this.explicitlyActedIds.add(state.id);
      void this.stubManager.openBlipWithStub(file, state.id);
    });

    const deferBtn = footer.createEl("button", {
      cls: "blips-btn blips-defer-btn",
      text: "Defer",
    });
    deferBtn.addEventListener("click", () => {
      void this.handleDefer(state.id);
    });

    return card;
  }

  private renderMovesSection(
    card: HTMLElement,
    state: BlipState,
    file: TFile,
    moves: MoveItem[],
  ): void {
    const movesWrap = card.createDiv({ cls: "blips-moves-wrap" });
    const first = moves[0]!;
    const extraCount = moves.length - 1;
    const isTrayOpen = this.expandedTrayIds.has(state.id);

    const peek = movesWrap.createEl("button", { cls: "blips-move-peek" });
    const peekParts = [`💡 ${first.text}`];
    if (this.store.settings.showMoveMinutes && first.minutes !== undefined) {
      peekParts.push(`${first.minutes} min`);
    }
    if (extraCount > 0) {
      peekParts.push(`+${extraCount}`);
    }
    peek.setText(peekParts.join(" · "));

    const tray = movesWrap.createDiv({
      cls: `blips-move-tray ${isTrayOpen ? "is-open" : ""}`,
    });

    peek.addEventListener("click", (evt) => {
      evt.stopPropagation();
      if (this.expandedTrayIds.has(state.id)) {
        this.expandedTrayIds.delete(state.id);
        tray.removeClass("is-open");
      } else {
        this.expandedTrayIds.add(state.id);
        tray.addClass("is-open");
      }
    });

    for (const move of moves) {
      const moveCard = tray.createDiv({ cls: "blips-move-card" });
      const textEl = moveCard.createDiv({ cls: "blips-move-text", text: move.text });
      if (this.store.settings.showMoveMinutes && move.minutes !== undefined) {
        textEl.createSpan({
          cls: "blips-move-minutes",
          text: ` · ${move.minutes} min`,
        });
      }

      if (move.searchQuery) {
        moveCard.createEl("a", {
          cls: "blips-move-search",
          text: `Search: ${move.searchQuery} ↗`,
          href: buildMoveSearchUrl(move.searchQuery),
          attr: { target: "_blank", rel: "noopener noreferrer" },
        });
      }

      const btnRow = moveCard.createDiv({ cls: "blips-move-actions" });

      const doBtn = btnRow.createEl("button", {
        cls: "blips-btn blips-btn-sm blips-primary-btn",
        text: "Do",
      });
      doBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.explicitlyActedIds.add(state.id);
        void this.stubManager.openBlipWithStub(file, state.id, move);
      });

      const putDownBtn = btnRow.createEl("button", {
        cls: "blips-btn blips-btn-sm",
        text: "Put down",
      });
      putDownBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        void this.store.putDownMove(state.id, move.id);
      });

      const rejectBtn = btnRow.createEl("button", {
        cls: "blips-btn blips-btn-sm blips-btn-subtle",
        text: "✕ Not this",
      });
      rejectBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        new RejectMoveModal(this.app, move.text, (reason) => {
          void this.store.rejectMove(state.id, move, reason);
        }).open();
      });
    }
  }

  private setupObserver(): void {
    if (!this.scrollerEl) return;

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.6) continue;
          const el = entry.target as HTMLElement;
          const idx = Number(el.dataset.index ?? "0");
          const blipId = el.dataset.blipId ?? null;
          const isDue = el.dataset.isDue === "1";

          if (blipId !== this.activeCardId) {
            this.handleLeavingPreviousCard();
            this.activeIndex = idx;
            this.activeCardId = blipId;
            this.activeCardWasDue = isDue;
            this.activeCardShownAt = Date.now();
            if (blipId) {
              void this.store.markSeen(blipId);
            }
          }
        }
      },
      { root: this.scrollerEl, threshold: 0.6 },
    );

    for (const cardEl of this.cardEls) {
      this.observer.observe(cardEl);
    }
  }

  private handleLeavingPreviousCard(): void {
    const prevId = this.activeCardId;
    if (!prevId) return;

    const dwelledMs = Date.now() - this.activeCardShownAt;
    const wasExplicitlyActed = this.explicitlyActedIds.has(prevId);
    this.explicitlyActedIds.delete(prevId);

    // Engaged = non-skipped: if the user viewed a due card and moved on without skipping/deferring
    if (
      this.store.settings.engageOnViewWithoutSkip &&
      this.activeCardWasDue &&
      !wasExplicitlyActed &&
      dwelledMs >= VIEW_ENGAGE_DWELL_MS
    ) {
      void this.store.markEngaged(prevId, "view");
    }
  }

  private async handleDefer(blipId: BlipId): Promise<void> {
    this.explicitlyActedIds.add(blipId);
    const nextIdx = Math.min(this.cardEls.length - 1, this.activeIndex + 1);
    await this.store.deferBlip(blipId);
    if (this.cardEls[nextIdx]) {
      this.scrollToCard(nextIdx);
    }
  }

  private async handleRetire(blipId: BlipId): Promise<void> {
    this.explicitlyActedIds.add(blipId);
    await this.store.retireBlip(blipId);
    new Notice("Retired to attic");
  }
}
