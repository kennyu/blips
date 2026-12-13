import type { AfterDueBehavior } from "@blips/domain";
import { App, Plugin, PluginSettingTab, Setting } from "obsidian";
import type { BlipsStore } from "./store";

export class BlipsSettingTab extends PluginSettingTab {
  private readonly store: BlipsStore;

  constructor(app: App, plugin: Plugin, store: BlipsStore) {
    super(app, plugin);
    this.store = store;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Blips" });
    containerEl.createEl("p", {
      text: "Settings are stored in _blips/settings.json. For Obsidian Sync across desktop and iPhone, enable “Sync all other types” so _blips/log/*.jsonl syncs automatically.",
      cls: "setting-item-description",
    });

    new Setting(containerEl)
      .setName("Inbox folder")
      .setDesc("New blips created with + go here, and any new .md file dropped here is adopted automatically.")
      .addText((text) =>
        text.setValue(this.store.settings.inboxFolder).onChange((value) => {
          const trimmed = value.trim();
          if (trimmed.length > 0) {
            void this.store.saveSettings({ ...this.store.settings, inboxFolder: trimmed });
          }
        }),
      );

    new Setting(containerEl)
      .setName("After due blips")
      .setDesc("What the feed shows once today's due blips run out.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("soonest", "Continue with soonest upcoming")
          .addOption("divider", "Show caught-up divider, then continue")
          .addOption("stop", "Stop at the end of due blips")
          .setValue(this.store.settings.afterDue)
          .onChange((value) => {
            void this.store.saveSettings({
              ...this.store.settings,
              afterDue: value as AfterDueBehavior,
            });
          }),
      );

    new Setting(containerEl)
      .setName("Count viewing without skipping as engaged")
      .setDesc("Off by default (only editing, ticking todos, or doing a move counts as engaged). Turn on to also treat scrolling past a due card without Defer as engaged.")
      .addToggle((toggle) =>
        toggle.setValue(this.store.settings.engageOnViewWithoutSkip).onChange((value) => {
          void this.store.saveSettings({
            ...this.store.settings,
            engageOnViewWithoutSkip: value,
          });
        }),
      );

    new Setting(containerEl)
      .setName("Auto-insert dated entry stub on edit")
      .setDesc("Off by default. When enabled, opening a blip from the feed appends `YYYY-MM-DD: ` at the end as a lightweight inline journal (auto-removed if left empty).")
      .addToggle((toggle) =>
        toggle.setValue(this.store.settings.autoDatedStub).onChange((value) => {
          void this.store.saveSettings({
            ...this.store.settings,
            autoDatedStub: value,
          });
        }),
      );

    new Setting(containerEl)
      .setName("Show estimated time on moves")
      .setDesc("Hidden by default to keep cards calm and uncluttered.")
      .addToggle((toggle) =>
        toggle.setValue(this.store.settings.showMoveMinutes).onChange((value) => {
          void this.store.saveSettings({
            ...this.store.settings,
            showMoveMinutes: value,
          });
        }),
      );

    containerEl.createEl("h3", { text: "Scheduling" });

    new Setting(containerEl)
      .setName("Engagement gap (days)")
      .setDesc("How many days until an engaged blip returns (default: 2).")
      .addText((text) =>
        text.setValue(String(this.store.settings.engagementGapDays)).onChange((value) => {
          const n = Number.parseInt(value, 10);
          if (Number.isFinite(n) && n >= 1) {
            void this.store.saveSettings({ ...this.store.settings, engagementGapDays: n });
          }
        }),
      );

    new Setting(containerEl)
      .setName("Defer multiplier")
      .setDesc("Factor to grow the gap on each consecutive defer (default: 2).")
      .addText((text) =>
        text.setValue(String(this.store.settings.deferMultiplier)).onChange((value) => {
          const n = Number.parseFloat(value);
          if (Number.isFinite(n) && n >= 1) {
            void this.store.saveSettings({ ...this.store.settings, deferMultiplier: n });
          }
        }),
      );

    new Setting(containerEl)
      .setName("Attic after consecutive defers")
      .setDesc("Automatically retire a blip to the attic after this many defers in a row (default: 6).")
      .addText((text) =>
        text.setValue(String(this.store.settings.atticAfterDefers)).onChange((value) => {
          const n = Number.parseInt(value, 10);
          if (Number.isFinite(n) && n >= 1) {
            void this.store.saveSettings({ ...this.store.settings, atticAfterDefers: n });
          }
        }),
      );

    containerEl.createEl("h3", { text: "Worker & Claude (Slice 2)" });

    new Setting(containerEl)
      .setName("Claude CLI command")
      .setDesc("Command used by the local worker binary to generate moves (default: claude).")
      .addText((text) =>
        text.setValue(this.store.settings.claudeCommand).onChange((value) => {
          const trimmed = value.trim();
          if (trimmed.length > 0) {
            void this.store.saveSettings({ ...this.store.settings, claudeCommand: trimmed });
          }
        }),
      );

    new Setting(containerEl)
      .setName("Claude model")
      .setDesc("Model alias or full name passed to `claude -p --model` (default: sonnet).")
      .addText((text) =>
        text.setValue(this.store.settings.claudeModel).onChange((value) => {
          const trimmed = value.trim();
          if (trimmed.length > 0) {
            void this.store.saveSettings({ ...this.store.settings, claudeModel: trimmed });
          }
        }),
      );

    new Setting(containerEl)
      .setName("This device ID")
      .setDesc(`Local-only identifier for this device's append-only log: _blips/log/${this.store.deviceId}.jsonl`)
      .addText((text) => {
        text.setValue(this.store.deviceId);
        text.setDisabled(true);
      });
  }
}
