import { describe, expect, test } from "bun:test";
import {
  buildFeed,
  parseEventLog,
  parseSettings,
  replayEvents,
  schedule,
  serializeEvent,
  shouldLogSeenToday,
  type BlipEvent,
} from "../src";

describe("schedule & replay", () => {
  test("created sets gap=1, due=tomorrow, deferStreak=0", () => {
    const state = schedule(undefined, {
      t: "2026-12-06T10:00:00Z",
      date: "2026-12-06",
      dev: "mac-1",
      blip: "b1",
      event: "created",
    });

    expect(state.status).toBe("active");
    expect(state.gap).toBe(1);
    expect(state.due).toBe("2026-12-07");
    expect(state.deferStreak).toBe(0);
    expect(state.lastSeen).toBeNull();
  });

  test("deferring a due blip doubles gap until attic at streak 6", () => {
    let state = schedule(undefined, {
      t: "2026-12-01T10:00:00Z",
      date: "2026-12-01",
      dev: "phone-1",
      blip: "b1",
      event: "created",
    });

    // Engage first so gap becomes 2 (matching 2 -> 4 -> 8 -> 16 -> 32 -> 64)
    state = schedule(state, {
      t: "2026-12-02T10:00:00Z",
      date: "2026-12-02",
      dev: "phone-1",
      blip: "b1",
      event: "engaged",
    });
    expect(state.gap).toBe(2);
    expect(state.due).toBe("2026-12-04");

    const expectedGaps = [4, 8, 16, 32, 64, 128];
    for (let i = 0; i < expectedGaps.length; i++) {
      state = schedule(state, {
        t: `2027-0${i + 1}-01T10:00:00Z`,
        date: state.due,
        dev: "phone-1",
        blip: "b1",
        event: "defer",
      });
      expect(state.gap).toBe(expectedGaps[i]!);
      expect(state.deferStreak).toBe(i + 1);
      expect(state.status).toBe(i + 1 >= 6 ? "attic" : "active");
    }
  });

  test("deferring a blip that is not yet due keeps gap and streak unchanged", () => {
    const created = schedule(undefined, {
      t: "2026-12-01T10:00:00Z",
      date: "2026-12-01",
      dev: "mac-1",
      blip: "b1",
      event: "created",
    });
    const engaged = schedule(created, {
      t: "2026-12-02T10:00:00Z",
      date: "2026-12-02",
      dev: "mac-1",
      blip: "b1",
      event: "engaged",
    });
    // Due is 2026-12-04, defer on 2026-12-03 (before due)
    const deferredEarly = schedule(engaged, {
      t: "2026-12-03T10:00:00Z",
      date: "2026-12-03",
      dev: "mac-1",
      blip: "b1",
      event: "defer",
    });

    expect(deferredEarly.gap).toBe(2);
    expect(deferredEarly.deferStreak).toBe(0);
    expect(deferredEarly.due).toBe("2026-12-05");
  });

  test("editing an attic blip never revives it; only revive does", () => {
    let state = schedule(undefined, {
      t: "2026-12-01T10:00:00Z",
      date: "2026-12-01",
      dev: "mac-1",
      blip: "b1",
      event: "created",
    });
    state = schedule(state, {
      t: "2026-12-02T10:00:00Z",
      date: "2026-12-02",
      dev: "mac-1",
      blip: "b1",
      event: "retire",
    });
    expect(state.status).toBe("attic");

    state = schedule(state, {
      t: "2026-12-03T10:00:00Z",
      date: "2026-12-03",
      dev: "mac-1",
      blip: "b1",
      event: "engaged",
    });
    expect(state.status).toBe("attic");

    state = schedule(state, {
      t: "2026-12-04T10:00:00Z",
      date: "2026-12-04",
      dev: "mac-1",
      blip: "b1",
      event: "revive",
    });
    expect(state.status).toBe("active");
    expect(state.gap).toBe(1);
    expect(state.due).toBe("2026-12-05");
    expect(state.deferStreak).toBe(0);
  });

  test("replayEvents handles out-of-order multi-device logs and duplicate engaged events", () => {
    const events: BlipEvent[] = [
      {
        t: "2026-12-05T12:00:00Z",
        date: "2026-12-05",
        dev: "worker",
        blip: "b1",
        event: "engaged",
      },
      {
        t: "2026-12-05T11:59:00Z",
        date: "2026-12-05",
        dev: "phone-1",
        blip: "b1",
        event: "engaged",
      },
      {
        t: "2026-12-04T09:00:00Z",
        date: "2026-12-04",
        dev: "phone-1",
        blip: "b1",
        event: "defer",
      },
      {
        t: "2026-12-01T08:00:00Z",
        date: "2026-12-01",
        dev: "mac-1",
        blip: "b1",
        event: "created",
      },
    ];

    const states = replayEvents(events);
    const b1 = states.get("b1")!;
    expect(b1.status).toBe("active");
    expect(b1.gap).toBe(2);
    expect(b1.due).toBe("2026-12-07");
    expect(b1.deferStreak).toBe(0);
  });

  test("shouldLogSeenToday limits seen events to once per day per device", () => {
    let state = schedule(undefined, {
      t: "2026-12-01T08:00:00Z",
      date: "2026-12-01",
      dev: "mac-1",
      blip: "b1",
      event: "created",
    });
    expect(shouldLogSeenToday(state, "mac-1", "2026-12-02")).toBe(true);

    state = schedule(state, {
      t: "2026-12-02T08:00:00Z",
      date: "2026-12-02",
      dev: "mac-1",
      blip: "b1",
      event: "seen",
    });
    expect(shouldLogSeenToday(state, "mac-1", "2026-12-02")).toBe(false);
    expect(shouldLogSeenToday(state, "phone-1", "2026-12-02")).toBe(true);
    expect(shouldLogSeenToday(state, "mac-1", "2026-12-03")).toBe(true);
  });
});

describe("log parsing & settings", () => {
  test("parseEventLog round-trips valid events and tolerates corrupt lines", () => {
    const e1: BlipEvent = {
      t: "2026-12-06T09:14:03Z",
      date: "2026-12-06",
      dev: "phone-1",
      blip: "01JF123",
      event: "defer",
    };
    const raw = `${serializeEvent(e1)}not-json\n{"event":"unknown"}\n\n`;
    const result = parseEventLog(raw);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toEqual(e1);
    expect(result.errors).toHaveLength(2);
  });

  test("parseSettings merges safely with defaults", () => {
    const settings = parseSettings(
      JSON.stringify({
        afterDue: "divider",
        engagementGapDays: 3,
        showMoveMinutes: true,
        atticAfterDefers: -5, // invalid, falls back to default
      }),
    );
    expect(settings.afterDue).toBe("divider");
    expect(settings.engagementGapDays).toBe(3);
    expect(settings.showMoveMinutes).toBe(true);
    expect(settings.atticAfterDefers).toBe(6);
    expect(settings.engageOnViewWithoutSkip).toBe(false);
    expect(settings.autoDatedStub).toBe(false);
  });
});

describe("buildFeed", () => {
  test("orders unseen due blips first, then least recently seen, then upcoming", () => {
    const events: BlipEvent[] = [
      // b1: due 2026-12-02, seen recently
      { t: "2026-12-01T08:00:00Z", date: "2026-12-01", dev: "d1", blip: "b1", event: "created" },
      { t: "2026-12-05T12:00:00Z", date: "2026-12-05", dev: "d1", blip: "b1", event: "seen" },
      // b2: due 2026-12-02, seen earlier
      { t: "2026-12-01T09:00:00Z", date: "2026-12-01", dev: "d1", blip: "b2", event: "created" },
      { t: "2026-12-03T12:00:00Z", date: "2026-12-03", dev: "d1", blip: "b2", event: "seen" },
      // b3: due 2026-12-02, never seen
      { t: "2026-12-01T10:00:00Z", date: "2026-12-01", dev: "d1", blip: "b3", event: "created" },
      // b4: upcoming due 2026-12-08
      { t: "2026-12-06T08:00:00Z", date: "2026-12-06", dev: "d1", blip: "b4", event: "created" },
      { t: "2026-12-06T09:00:00Z", date: "2026-12-06", dev: "d1", blip: "b4", event: "engaged" },
      // b5: retired (excluded)
      { t: "2026-12-01T08:00:00Z", date: "2026-12-01", dev: "d1", blip: "b5", event: "created" },
      { t: "2026-12-02T08:00:00Z", date: "2026-12-02", dev: "d1", blip: "b5", event: "retire" },
    ];

    const states = replayEvents(events);
    const existing = new Set(["b1", "b2", "b3", "b4", "b5"]);

    const withDivider = buildFeed(states, existing, "2026-12-06", { afterDue: "divider" });
    expect(withDivider.map((i) => (i.kind === "blip" ? i.state.id : "DIVIDER"))).toEqual([
      "b3",
      "b2",
      "b1",
      "DIVIDER",
      "b4",
    ]);

    const stopped = buildFeed(states, existing, "2026-12-06", { afterDue: "stop" });
    expect(stopped.map((i) => (i.kind === "blip" ? i.state.id : "DIVIDER"))).toEqual([
      "b3",
      "b2",
      "b1",
    ]);

    const withConflict = buildFeed(states, existing, "2026-12-06", { afterDue: "stop" }, [
      { blipId: "b1", primaryPath: "Blips/idea.md", duplicatePaths: ["Blips/idea 2.md"] },
    ]);
    expect(withConflict[0]).toEqual({
      kind: "conflict",
      conflict: {
        blipId: "b1",
        primaryPath: "Blips/idea.md",
        duplicatePaths: ["Blips/idea 2.md"],
      },
    });
  });
});
