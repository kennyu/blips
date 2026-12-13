import { describe, expect, test } from "bun:test";
import {
  buildMoveSearchUrl,
  cleanupUnusedStub,
  extractBlipId,
  extractTitle,
  getActiveMovesForBlip,
  insertDatedStub,
  insertMoveStub,
  parseCheckboxes,
  removeBlipId,
  resolveConflictFiles,
  schedule,
  setBlipId,
  toggleCheckboxAtLine,
} from "../src";

describe("markdown frontmatter & checkboxes", () => {
  test("extractBlipId, setBlipId, and removeBlipId preserve existing frontmatter", () => {
    const plain = "# Idea\n\nSome text\n";
    expect(extractBlipId(plain)).toBeNull();

    const withId = setBlipId(plain, "01TESTID");
    expect(extractBlipId(withId)).toBe("01TESTID");
    expect(withId).toContain("# Idea");

    const withTags = "---\ntags:\n  - reading\n---\n# Book\n";
    const taggedWithId = setBlipId(withTags, "01BOOK");
    expect(extractBlipId(taggedWithId)).toBe("01BOOK");
    expect(taggedWithId).toContain("tags:\n  - reading");

    const removed = removeBlipId(taggedWithId);
    expect(extractBlipId(removed)).toBeNull();
    expect(removed).toContain("tags:\n  - reading");

    const removedAll = removeBlipId(withId);
    expect(removedAll).toBe(plain);
  });

  test("parseCheckboxes ignores frontmatter and code fences, toggleCheckboxAtLine flips accurately", () => {
    const md = [
      "---",
      "blip: 01ABC",
      "---",
      "# Reading plan",
      "- [ ] Read chapter 1",
      "  - [x] Highlight notes",
      "```markdown",
      "- [ ] Fake checkbox inside code fence",
      "```",
      "* [ ] Summarize key argument",
    ].join("\n");

    const todos = parseCheckboxes(md);
    expect(todos).toHaveLength(3);
    expect(todos[0]).toMatchObject({ lineIndex: 4, checked: false, text: "Read chapter 1" });
    expect(todos[1]).toMatchObject({ lineIndex: 5, checked: true, text: "Highlight notes", indent: "  " });
    expect(todos[2]).toMatchObject({ lineIndex: 9, checked: false, text: "Summarize key argument" });

    const toggled = toggleCheckboxAtLine(md, 4);
    expect(toggled).not.toBeNull();
    expect(toggled!.checked).toBe(true);
    expect(toggled!.content.split("\n")[4]).toBe("- [x] Read chapter 1");

    const untoggled = toggleCheckboxAtLine(toggled!.content, 5);
    expect(untoggled!.checked).toBe(false);
    expect(untoggled!.content.split("\n")[5]).toBe("  - [ ] Highlight notes");
  });

  test("extractTitle uses heading, first body line, or fallback filename", () => {
    expect(extractTitle("---\nblip: 1\n---\n# My Heading\nBody", "foo.md")).toBe("My Heading");
    expect(extractTitle("---\nblip: 1\n---\nJust a thought\nMore", "foo.md")).toBe("Just a thought");
    expect(extractTitle("---\nblip: 1\n---\n\n", "my-note.md")).toBe("my-note");
  });

  test("resolveConflictFiles picks non-conflict filename first, then oldest ctime", () => {
    const resolved = resolveConflictFiles([
      { path: "Blips/idea 2.md", ctime: 100 },
      { path: "Blips/idea.md", ctime: 200 },
      { path: "Blips/idea.sync-conflict-20261206.md", ctime: 50 },
    ]);
    expect(resolved).toEqual({
      primary: "Blips/idea.md",
      duplicates: ["Blips/idea.sync-conflict-20261206.md", "Blips/idea 2.md"],
    });
  });
});

describe("dated stubs", () => {
  test("insertDatedStub appends stub and skips duplicate on same day", () => {
    const initial = "---\nblip: b1\n---\nA living thought\n";
    const inserted = insertDatedStub(initial, "2026-12-06");
    expect(inserted.stub).toBe("2026-12-06: ");
    expect(inserted.content).toBe("---\nblip: b1\n---\nA living thought\n\n2026-12-06: ");
    expect(inserted.cursorOffset).toBe(inserted.content.length);

    // Same-day reopen does not insert a duplicate stub
    const typed = `${inserted.content}Added a line`;
    const reopened = insertDatedStub(typed, "2026-12-06");
    expect(reopened.stub).toBeNull();
    expect(reopened.content).toBe(typed);
  });

  test("cleanupUnusedStub removes untouched stub and keeps typed entry", () => {
    const initial = "Note body\n";
    const inserted = insertDatedStub(initial, "2026-12-06");

    const untouched = cleanupUnusedStub(inserted.content, inserted.stub!);
    expect(untouched.removed).toBe(true);
    expect(untouched.userTyped).toBe(false);
    expect(untouched.content).toBe("Note body\n");

    const typedContent = `${inserted.content}New insight`;
    const kept = cleanupUnusedStub(typedContent, inserted.stub!);
    expect(kept.removed).toBe(false);
    expect(kept.userTyped).toBe(true);
    expect(kept.content).toBe(typedContent);
  });

  test("insertMoveStub always appends move stub even on same day", () => {
    const note = "Body\n\n2026-12-06: Earlier note";
    const res = insertMoveStub(note, "2026-12-06", "Name one question");
    expect(res.stub).toBe("2026-12-06 · Name one question: ");
    expect(res.content).toBe("Body\n\n2026-12-06: Earlier note\n\n2026-12-06 · Name one question: ");
  });
});

describe("moves", () => {
  test("prefers LLM moves, respects put-down today and permanent rejections, falls back to playbook", () => {
    let state = schedule(undefined, {
      t: "2026-12-01T08:00:00Z",
      date: "2026-12-01",
      dev: "d1",
      blip: "b1",
      event: "created",
    });

    // Playbook fallback when no LLM moves exist
    const fallback = getActiveMovesForBlip(state, "2026-12-06", 3);
    expect(fallback).toHaveLength(3);
    expect(fallback.every((m) => m.source === "playbook")).toBe(true);

    // Add LLM moves
    state = schedule(state, {
      t: "2026-12-06T08:00:00Z",
      date: "2026-12-06",
      dev: "worker",
      blip: "b1",
      event: "moves-offered",
      moves: [
        { id: "m1", text: "LLM Move 1", source: "llm", minutes: 2 },
        { id: "m2", text: "LLM Move 2", source: "llm", searchQuery: "wiki:Evergreen notes" },
      ],
    });

    const withLlm = getActiveMovesForBlip(state, "2026-12-06", 3);
    expect(withLlm[0]!.id).toBe("m1");
    expect(withLlm[1]!.id).toBe("m2");
    expect(withLlm[2]!.source).toBe("playbook");

    // Put down m1 today, reject m2 permanently
    state = schedule(state, {
      t: "2026-12-06T09:00:00Z",
      date: "2026-12-06",
      dev: "phone",
      blip: "b1",
      event: "move-put-down",
      moveId: "m1",
    });
    state = schedule(state, {
      t: "2026-12-06T09:01:00Z",
      date: "2026-12-06",
      dev: "phone",
      blip: "b1",
      event: "move-rejected",
      moveId: "m2",
      reason: "Too broad",
    });

    const todayMoves = getActiveMovesForBlip(state, "2026-12-06", 3);
    expect(todayMoves.some((m) => m.id === "m1")).toBe(false);
    expect(todayMoves.some((m) => m.id === "m2")).toBe(false);

    // Tomorrow, m1 returns but m2 stays rejected
    const tomorrowMoves = getActiveMovesForBlip(state, "2026-12-07", 3);
    expect(tomorrowMoves.some((m) => m.id === "m1")).toBe(true);
    expect(tomorrowMoves.some((m) => m.id === "m2")).toBe(false);

    expect(buildMoveSearchUrl("wiki:Evergreen notes")).toBe(
      "https://en.wikipedia.org/wiki/Special:Search?search=Evergreen%20notes",
    );
    expect(buildMoveSearchUrl("Andy Matuschak blips")).toBe(
      "https://www.google.com/search?q=Andy%20Matuschak%20blips",
    );
  });
});
