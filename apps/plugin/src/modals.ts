import { App, Modal, Setting } from "obsidian";

export class NewBlipModal extends Modal {
  private title = "";
  private readonly onSubmit: (title: string) => void;

  constructor(app: App, onSubmit: (title: string) => void) {
    super(app);
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("blips-modal");
    contentEl.createEl("h3", { text: "New blip" });

    new Setting(contentEl)
      .setName("Title")
      .setDesc("Optional — leave blank for a dated note in Blips/")
      .addText((text) => {
        text.setPlaceholder("What caught your attention?");
        text.onChange((val) => {
          this.title = val;
        });
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.submit();
          }
        });
        window.setTimeout(() => text.inputEl.focus(), 30);
      });

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) =>
        btn
          .setButtonText("Create")
          .setCta()
          .onClick(() => {
            this.submit();
          }),
      );
  }

  private submit(): void {
    this.close();
    this.onSubmit(this.title);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class RejectMoveModal extends Modal {
  private reason = "";
  private readonly moveText: string;
  private readonly onSubmit: (reason: string) => void;

  constructor(app: App, moveText: string, onSubmit: (reason: string) => void) {
    super(app);
    this.moveText = moveText;
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("blips-modal");
    contentEl.createEl("h3", { text: "Skip this move permanently" });
    contentEl.createEl("p", {
      text: this.moveText,
      cls: "blips-modal-quote",
    });

    new Setting(contentEl)
      .setName("Why not? (optional)")
      .setDesc("Helps future moves fit this blip better.")
      .addText((text) => {
        text.setPlaceholder("e.g. Too broad, already did this, not that kind of note");
        text.onChange((val) => {
          this.reason = val;
        });
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.submit();
          }
        });
        window.setTimeout(() => text.inputEl.focus(), 30);
      });

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) =>
        btn
          .setButtonText("Not this")
          .setCta()
          .onClick(() => {
            this.submit();
          }),
      );
  }

  private submit(): void {
    this.close();
    this.onSubmit(this.reason);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
