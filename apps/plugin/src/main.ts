import { Notice, Plugin, TFile } from "obsidian";
import { BLIPS_BROWSE_VIEW_TYPE, BlipsBrowseView } from "./browse-view";
import { BLIPS_FEED_VIEW_TYPE, BlipsFeedView } from "./feed-view";
import { NewBlipModal } from "./modals";
import { BlipsSettingTab } from "./settings-tab";
import { BlipsStore } from "./store";
import { StubManager } from "./stub-manager";

export default class BlipsPlugin extends Plugin {
  private store!: BlipsStore;
  private stubManager!: StubManager;

  async onload(): Promise<void> {
    this.store = new BlipsStore(this.app);
    this.stubManager = new StubManager(this.app, this.store);

    this.registerView(
      BLIPS_FEED_VIEW_TYPE,
      (leaf) =>
        new BlipsFeedView(leaf, this.store, this.stubManager, () => this.activateBrowseView()),
    );

    this.registerView(
      BLIPS_BROWSE_VIEW_TYPE,
      (leaf) =>
        new BlipsBrowseView(leaf, this.store, this.stubManager, () => this.activateFeedView()),
    );

    this.addRibbonIcon("sparkles", "Open Blips feed", () => {
      void this.activateFeedView();
    });

    this.addCommand({
      id: "open-feed",
      name: "Open Blips feed",
      callback: () => {
        void this.activateFeedView();
      },
    });

    this.addCommand({
      id: "open-browse",
      name: "Open Blips browse & todos",
      callback: () => {
        void this.activateBrowseView();
      },
    });

    this.addCommand({
      id: "new-blip",
      name: "Create new blip",
      callback: () => {
        new NewBlipModal(this.app, (title) => {
          void (async () => {
            const { file, blipId } = await this.store.createNewBlip(title);
            await this.stubManager.openBlipWithStub(file, blipId);
          })();
        }).open();
      },
    });

    this.addCommand({
      id: "make-this-a-blip",
      name: "Make this note a blip",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          void (async () => {
            const id = await this.store.makeNoteABlip(file);
            if (id) new Notice("Added note to Blips");
          })();
        }
        return true;
      },
    });

    this.addCommand({
      id: "stop-being-a-blip",
      name: "Stop tracking this note as a blip",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          void (async () => {
            const removed = await this.store.stopTrackingBlip(file);
            new Notice(removed ? "Removed from Blips" : "Note is not a blip");
          })();
        }
        return true;
      },
    });

    this.addSettingTab(new BlipsSettingTab(this.app, this, this.store));

    this.app.workspace.onLayoutReady(() => {
      void this.store.initialize();
    });

    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file instanceof TFile) {
          void this.store.handleFileCreated(file);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile) {
          void this.store.handleFileModified(file);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile) {
          void this.store.handleFileDeleted(file);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile) {
          void this.store.handleFileRenamed(file, oldPath);
        }
      }),
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        void this.stubManager.handleActiveLeafChange();
      }),
    );
  }

  async onunload(): Promise<void> {
    await this.stubManager.cleanupAll();
  }

  async activateFeedView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(BLIPS_FEED_VIEW_TYPE);
    const leaf = existing[0] ?? this.app.workspace.getLeaf(false);
    await leaf.setViewState({ type: BLIPS_FEED_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  async activateBrowseView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(BLIPS_BROWSE_VIEW_TYPE);
    const leaf = existing[0] ?? this.app.workspace.getLeaf(false);
    await leaf.setViewState({ type: BLIPS_BROWSE_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }
}
