import { extractTitle, type BlipState } from "@blips/domain";
import { ItemView, Notice, WorkspaceLeaf, setIcon } from "obsidian";
import type { BlipsStore } from "./store";
import type { StubManager } from "./stub-manager";

export const BLIPS_BROWSE_VIEW_TYPE = "blips-browse-view";

type BrowseTab = "active" | "attic" | "todos";

export class BlipsBrowseView extends ItemView {
  private readonly store: BlipsStore;
  private readonly stubManager: StubManager;
  private readonly openFeed: () => Promise<void>;

  private unsubscribeStore: (() => void) | null = null;
  private currentTab: BrowseTab = "active";
  private searchQuery = "";
  private listContainerEl: HTMLElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    store: BlipsStore,
    stubManager: StubManager,
    openFeed: () => Promise<void>,
  ) {
    super(leaf);
    this.store = store;
    this.stubManager = stubManager;
    this.openFeed = openFeed;
  }

  getViewType(): string {
    return BLIPS_BROWSE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Blips Browse";
  }

  getIcon(): string {
    return "list";
  }

  async onOpen(): Promise<void> {
    this.unsubscribeStore = this.store.onChange(() => {
      void this.renderList();
    });
    this.renderShell();
    await this.renderList();
  }

  async onClose(): Promise<void> {
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }
  }

  private renderShell(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("blips-browse-root");

    const topbar = root.createDiv({ cls: "blips-topbar" });
    topbar.createDiv({ cls: "blips-topbar-title", text: "Browse" });

    const feedBtn = topbar.createEl("button", {
      cls: "blips-icon-btn",
      attr: { "aria-label": "Back to Feed" },
    });
    setIcon(feedBtn, "sparkles");
    feedBtn.createSpan({ text: "Feed" });
    feedBtn.addEventListener("click", () => {
      void this.openFeed();
    });

    const controls = root.createDiv({ cls: "blips-browse-controls" });

    const searchInput = controls.createEl("input", {
      type: "search",
      cls: "blips-search-input",
      attr: { placeholder: "Search blips or todos…" },
    });
    searchInput.value = this.searchQuery;
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      void this.renderList();
    });

    const tabsEl = controls.createDiv({ cls: "blips-tabs" });
    const tabs: Array<{ id: BrowseTab; label: string }> = [
      { id: "active", label: "Active" },
      { id: "todos", label: "Todos" },
      { id: "attic", label: "Attic" },
    ];

    for (const tab of tabs) {
      const btn = tabsEl.createEl("button", {
        cls: `blips-tab-btn ${this.currentTab === tab.id ? "is-active" : ""}`,
        text: tab.label,
      });
      btn.addEventListener("click", () => {
        this.currentTab = tab.id;
        tabsEl.querySelectorAll(".blips-tab-btn").forEach((el) => el.removeClass("is-active"));
        btn.addClass("is-active");
        void this.renderList();
      });
    }

    this.listContainerEl = root.createDiv({ cls: "blips-browse-list" });
  }

  private async renderList(): Promise<void> {
    const container = this.listContainerEl;
    if (!container) return;
    container.empty();

    const query = this.searchQuery.trim().toLowerCase();

    if (this.currentTab === "todos") {
      await this.renderTodosTab(container, query);
      return;
    }

    const wantStatus = this.currentTab;
    const rows: Array<{ state: BlipState; title: string; path: string; blipId: string }> = [];

    for (const [blipId, entry] of this.store.filesByBlipId.entries()) {
      const state = this.store.states.get(blipId);
      if (!state || state.status !== wantStatus) continue;
      let content = "";
      try {
        content = await this.app.vault.cachedRead(entry.file);
      } catch {
        continue;
      }
      const title = extractTitle(content, entry.file.basename);
      if (query && !title.toLowerCase().includes(query) && !content.toLowerCase().includes(query)) {
        continue;
      }
      rows.push({ state, title, path: entry.file.path, blipId });
    }

    rows.sort((a, b) => (a.state.due < b.state.due ? -1 : a.state.due > b.state.due ? 1 : 0));

    if (rows.length === 0) {
      container.createDiv({
        cls: "blips-browse-empty",
        text:
          wantStatus === "active"
            ? "No active blips match."
            : "The attic is empty.",
      });
      return;
    }

    for (const row of rows) {
      const itemEl = container.createDiv({ cls: "blips-browse-row" });
      const mainEl = itemEl.createDiv({ cls: "blips-browse-row-main" });
      mainEl.createDiv({ cls: "blips-browse-row-title", text: row.title });

      const metaParts = [row.path];
      if (wantStatus === "active") {
        metaParts.push(`next: ${row.state.due}`);
      }
      mainEl.createDiv({ cls: "blips-browse-row-meta", text: metaParts.join(" · ") });

      mainEl.addEventListener("click", () => {
        const entry = this.store.filesByBlipId.get(row.blipId);
        if (!entry) return;
        if (wantStatus === "active") {
          void this.stubManager.openBlipWithStub(entry.file, row.blipId);
        } else {
          void this.app.workspace.getLeaf(false).openFile(entry.file, { active: true });
        }
      });

      const actionEl = itemEl.createDiv({ cls: "blips-browse-row-actions" });
      if (wantStatus === "attic") {
        const reviveBtn = actionEl.createEl("button", {
          cls: "blips-btn blips-btn-sm blips-primary-btn",
          text: "Bring back",
        });
        reviveBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          void this.store.reviveBlip(row.blipId);
          new Notice(`Brought back "${row.title}"`);
        });
      } else {
        const retireBtn = actionEl.createEl("button", {
          cls: "blips-btn blips-btn-sm blips-btn-subtle",
          text: "Retire",
        });
        retireBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          void this.store.retireBlip(row.blipId);
          new Notice(`Retired "${row.title}"`);
        });
      }
    }
  }

  private async renderTodosTab(container: HTMLElement, query: string): Promise<void> {
    const allTodos = await this.store.collectOpenTodos();
    const filtered = query
      ? allTodos.filter(
          (item) =>
            item.todo.text.toLowerCase().includes(query) ||
            item.blipTitle.toLowerCase().includes(query),
        )
      : allTodos;

    if (filtered.length === 0) {
      container.createDiv({
        cls: "blips-browse-empty",
        text: "No open `- [ ]` todos across active blips.",
      });
      return;
    }

    for (const item of filtered) {
      const rowEl = container.createDiv({ cls: "blips-todo-row" });

      const cb = rowEl.createEl("input", {
        type: "checkbox",
        cls: "blips-todo-checkbox",
      });
      cb.checked = item.todo.checked;
      cb.addEventListener("change", () => {
        void this.store.toggleTodo(item.file, item.blipId, item.todo.lineIndex);
      });

      const bodyEl = rowEl.createDiv({ cls: "blips-todo-body" });
      bodyEl.createDiv({ cls: "blips-todo-text", text: item.todo.text });
      const linkBtn = bodyEl.createEl("button", {
        cls: "blips-todo-source",
        text: `↗ ${item.blipTitle}`,
      });
      linkBtn.addEventListener("click", () => {
        void this.app.workspace.getLeaf(false).openFile(item.file, { active: true });
      });
    }
  }
}
