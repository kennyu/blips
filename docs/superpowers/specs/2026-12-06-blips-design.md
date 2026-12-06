# Blips: design (v1)

_Status: complete draft, builder-reviewed, awaiting the user's approval._

# Stage 1: Foundation

## 1. Intent

> **Keep what catches your attention, and give it somewhere to grow.**

A question you keep coming back to. An article you mean to read. A recipe for some
Sunday. A line from a book. A reading plan that will take months. None of these is a
task yet, because there's nothing to tick off. But each is worth more than a note you'll
forget about.

Blips keeps them as living notes and brings them back to you one at a time, in a feed.
It borrows spaced repetition's growing intervals, but uses them for the opposite purpose.
Anki spaces out what you *know*. Blips spaces out what you *keep passing over*, until it
drifts off to the attic on its own. Whatever you're actively working on stays close.
Each time a blip comes back, you add a line, and it grows.

Todoist is for commitments, the clear next actions. When a task comes out of a blip,
it goes to Todoist, linked back to the notes it came from, and the blip carries on.
Everything you're only holding onto stays out of your task list.

**A good session:** you put your phone down feeling the time went into moving something
forward, not into clearing a backlog.

**What it isn't:** a guilty to-do list, an inbox to empty, or a feed to kill time.

**Inspiration:** Andy Matuschak, "Towards scalable blip cultivation" (2024) and
"Evergreen notes" (notes.andymatuschak.org/z5E5QawiXCMbtNtupvxeoEX), on notes that
accumulate over time. Also Alexander Fink's Inkling
(github.com/alexanderjfink/inkling). We borrow ideas from
both, not code. "Blip" is borrowed from Matuschak. The per-device event logs (§2b)
follow Inkling's approach.

## 2. Core concepts

- **Blip:** a living note for anything you want to keep coming back to. It is **an
  editable note with shortcuts**:
  - One Markdown file you can rewrite at any time, in Obsidian or nvim.
  - **Dated entries:** opening a blip from the feed puts today's date and a colon at
    the end, with the cursor ready. If you type, it stays; if you don't, it
    disappears.
  - **History:** every change is kept in git in the background. You never see it
    unless you go looking, but nothing is ever really lost.
  - **No types in v1.** An article, a question and a recipe are all just text, and
    links in them can be clicked.
- **Blips vs. tasks: the line is gray, and the design doesn't force a side.** But
  **Todoist only holds things with a clear next action**, a concrete step you could
  actually do ("read ch. 4"), not "think about farming". Anything without one
  belongs in a blip. A blip can attach next actions to itself as linked tasks.
  This is also the test the intake LLM applies to Todoist items (Stage 3).
- **Linked tasks:** a checkbox line *anywhere* in a blip that carries the marker
  `#todoist` becomes a Todoist task, for example
  `- [ ] read ch. 4 by friday #todoist`.
  - The worker creates the task with Todoist quick-add, so "by friday" becomes a
    due date. It then appends a visible link to that line:
    `[↗](https://app.todoist.com/app/task/<id>)`. The link is the tie between the
    line and the task.
  - The Todoist task's description links back to the blip.
  - **Only completion syncs, in both directions, within minutes** (the worker polls
    Todoist every few minutes). Ticking the box in the note completes the task, and
    completing the task in Todoist turns the line into `- [x]`. Editing the task's
    text or date in Todoist does not change the note.
  - Checkboxes without the marker are ordinary notes and never sync.
  - **No recurring tasks from blips.** If quick-add makes the task recurring (for
    example "every sunday"), the worker removes the recurrence and keeps only the
    first due date. _(Recurring commitments belong directly in Todoist.)_
  - A blip with linked tasks stays in the feed as usual.
- **Feed:** an endless vertical scroll of blip cards inside Obsidian, like Reels.
  Due blips come first.
- **Defer:** an explicit button. Each defer sends the blip further out.
- **Attic:** where retired blips go. They're out of the feed but searchable and can be
  brought back. Too many defers in a row sends a blip there automatically.
- **Source:** where a blip came from. In v1 that's either *written by you* (in
  Obsidian, nvim, or the feed's "+") or *brought in from Todoist*.

## 2a. Approach: an Obsidian plugin plus a background worker

**Approaches considered**

| | Approach | Trade-off |
|---|---|---|
| A | Installable web app + server on a VPS | Smoothest custom feed, but we'd have to build an editor, and the state lives on the server. |
| B | Obsidian plugin only | No server, and the editor is free. But nothing runs while Obsidian is closed, the Claude Agent SDK can't run on mobile, and two devices could both create the same Todoist task. |
| **C ✅** | **Obsidian plugin (all UI) + worker on one host machine (no UI)** | Obsidian's editor for free, the UI lives where the notes are, and all background jobs run on one machine. The cost: the feed is a bit less slick than a dedicated app, and it depends on the vault syncing to every device. |

**Chosen: C.**

```
Phone / laptop                         Worker host (the user's MacBook for now)
Obsidian + Blips plugin                Blips worker (no UI)
 ├─ feed, edit, defer, retire           ├─ Todoist intake scan + LLM sorting (Agent SDK)
 └─ reads/writes vault files            ├─ #todoist task sync, every few minutes
          ▲                             ├─ git snapshots + backups
          └──── vault sync (yours) ─────┴─ reads/writes the same vault files
```

- **The plugin** runs on Obsidian desktop and mobile. It must not use Node or
  Electron APIs (`isDesktopOnly: false`). **The plugin never calls Todoist or an
  LLM.** It only reads and writes vault files.
- **The worker** is the *only* thing that talks to Todoist and the LLM. That rules
  out two devices duplicating work. It runs whether or not Obsidian is open
  anywhere.
- **The worker host, for now, is the user's MacBook,** which is not always on. The
  worker runs only while the Mac is awake (§15 covers catching up). Moving it later
  to an always-on server (for example with Syncthing relaying the vault) needs no
  design change, only a different host.
- **Sync is out of band.** Blips doesn't do sync. The user's setup is **iCloud
  Drive** between the iPhone and the MacBook, and the worker reads the vault
  straight from the Mac's iCloud folder.
  - **Requirement for any sync setup:** every file in the vault, including
    `_blips/**/*.jsonl` and `.json`, must reach every device running Blips and the
    worker host.
  - **On the Mac, the vault must stay downloaded.** iCloud's "Optimize Mac Storage"
    can evict files and must not apply to this folder.
  - **Expect delay:** iCloud can take minutes to deliver changes, and nothing happens
    on the worker side while the Mac sleeps. The design tolerates this (events carry
    their own times, §2b), but suggestion cards and Todoist effects can lag.
  - **The state folder is visible (`_blips/`), not hidden,** because some sync tools
    skip dot-folders and Obsidian doesn't fire file events for them.
- **Offline comes for free:** the feed, editing, defers and retires all work
  offline. They're just file writes that sync later. Only Todoist effects wait for
  the worker.

## 2b. Principle: plaintext wherever possible

**Vault layout**

```
<your vault>/                     (the user's one vault; no separate Blips vault)
  Blips/                          default home for new blips (an inbox, nothing more)
    what-if-notes-decayed.md      a blip: any note whose frontmatter has `blip: <id>`
  Reading/dawn-of-everything.md   blips can live anywhere; moving them is fine
  _blips/
    log/
      <deviceId>.jsonl            one append-only event log per device and the worker
    settings.json                 tunables (scheduling constants, afterDue, …)
```

- **A blip is any note with a `blip: <id>` property**, wherever it sits in the vault.
  The `blip` key (rather than a bare `id`) avoids clashing with other notes' own
  properties. The id ties a note to its schedule, so moving or renaming the note is
  fine. Everything else lives in `_blips/`.
- **Notes stay clean.** That one property is the only thing Blips adds to a note.
- **Organizing is up to the user.** There's no promotion step and no required folder
  structure; blips are moved and grouped however the user likes over time.
- **State is an event log, one file per device.** Each device (each plugin install,
  plus the worker) only ever *appends* lines to *its own* log file. No two devices
  write the same file, so the sync tool never sees a conflict there.
  - **Events are facts**, never edited or deleted. For example:
    `{"t":"2026-12-06T09:14:03Z","dev":"phone-7f3a","blip":"01JF…","event":"defer"}`.
  - **The current state is computed, not stored.** Each reader loads every log,
    sorts the events by `(t, dev)` and replays them through `schedule()` (§6). Any
    device with the same logs gets the same state.
  - **What would be conflicts become ordering.** A defer on the phone and an edit
    on the laptop both count, in time order. Nothing is lost.
  - **Device id:** generated once per install and stored *locally* on that device
    (Obsidian local storage, not a synced file). Otherwise two devices could end up
    sharing a log.
  - **Size:** a few events a day is tiny, so there's no compaction in v1. A
    snapshot file can be added later if replay ever gets slow.
- **`settings.json`** changes rarely, and only from the plugin's settings screen. If
  two versions ever collide, the latest one wins. _(My call: settings conflicts are
  harmless.)_
- **Conflict copies:** iCloud (and tools like Syncthing) resolve clashes by making a second file
  (`note 2.md`, `note.sync-conflict-….md`). That leaves two files with the same `blip` id.
  - **The schedule** stays attached to the original file (the one whose name isn't a
    conflict pattern, or else the older one).
  - **The feed** shows a "Two copies of this blip" card that opens both files, so
    you can merge them by hand. Deleting the extra copy resolves it. _(My call.)_
- **Event times for edits seen late:** when the worker detects an edit made outside
  Obsidian, it timestamps the `engaged` event with the file's modification time,
  not its arrival time. Sync tools generally keep modification times. _(My call.)_
- **Note text conflicts** (the same note edited on two devices at once) are the sync
  tool's job. The worker only edits notes in two tiny ways (appending a Todoist link
  and ticking `[x]`). If the file changed while it was working, it re-reads and
  retries.
- **History and backup are git, run by the worker, kept outside the vault.** The repo
  lives on the worker host, with the vault as its working tree
  (`git --git-dir=<outside> --work-tree=<vault>`), so the vault never contains a
  `.git` folder. The worker commits automatically a few seconds after changes
  arrive (bursts become one commit). Pushing to an off-machine remote is planned,
  but **which remote and how often are deferred** (Open questions, Stage 4).

## 3. Goals, non-goals, anti-goals

**v1 goals**
1. A feed inside Obsidian that works on phone (vertical swipe) and desktop.
2. Create and edit blips, with effortless dated entries and silent version history.
3. Scheduling: blips you work on come back soon, and deferred blips phase out to the
   attic.
4. Pull blips out of Todoist. The nightly scan covers the Inbox, and a one-time first
   sweep covers all projects. Each item is suggested in the feed as "Bring it in?" and
   moves only when you say yes.
5. Linked tasks: marked checkbox lines in a blip become Todoist tasks, and completion
   syncs both ways.
6. Moves: each blip comes back with a few small, specific things to do with it
   (tailored by the LLM, with a built-in playbook fallback), and their outcomes are
   tracked.

**Non-goals for v1 (parked, not rejected)**
- A UI outside Obsidian (a web app or native app).
- Obsidian extras built for blips (wikilinks between blips, graph features). Ordinary
  Obsidian links and folders work as usual.
- A "promote" feature. Notes are simply moved or organized by hand.
- Other sources: email, other lists.
- Syncing task text, due date or other edits between Todoist and the note (v1
  syncs completion only).
- Blip types with their own card layouts (article, recipe, quote, and so on).
- Linking or merging blips.
- Multiple users or sharing.
- A Todoist UI extension (a "Send to Blips" button). The intake scan covers this
  need for now.

**Anti-goals (failures even if the app technically works)**
- **Becoming a guilty to-do list.** Blips must never feel like a pile of overdue
  obligations. There are no overdue counts and no red badges.
- **Silently losing or moving things.** Nothing leaves Todoist without your yes, and
  no edit is ever destroyed.
- **Mindless scrolling.** The feed is endless by choice, but it exists to help you
  think, not to keep you on the app.

---

# Stage 2: Behaviour

## 4. The feed

- **Where it lives:** a custom Obsidian view ("Blips feed"), opened from a ribbon
  icon or the command palette. On mobile it opens as a full tab.
- **Layout:** one card fills the view, with vertical snap scrolling. Vertical is
  deliberate: Obsidian mobile uses horizontal swipes for its sidebars. On desktop
  it's the same feed. Keyboard shortcuts are the builder's call (for example j/k
  for next/previous, `e` to edit, `d` to defer).
- **Order of due blips: least recently seen first.** A due blip you scroll past
  rotates to the back instead of sitting at the top of every session. This is a
  provisional choice and may be revisited.
- **After the due blips run out,** what the feed shows is a setting (`afterDue`):
  - `soonest` (default): keep going with the blips due soonest.
  - `divider`: show a "You're caught up" divider, then continue as `soonest`.
  - `stop`: the feed ends.
- **No guilt signals:** there are no overdue counts, no badges and no streaks shown.
- **Mixed-in cards:** Todoist "Bring it in?" suggestions (Stage 3), and "deleted blip
  had open tasks" prompts (§8), appear in the feed as their own card styles.
- **A card shows** the blip rendered with Obsidian's own Markdown renderer. Links can
  be clicked. Long notes are shown in part with "expand". _(My call: how much is
  shown before expanding.)_

## 5. Card actions (v1)

| Action | How | Effect |
|---|---|---|
| **Edit** | Tap the card | Opens the note in Obsidian's editor with a **dated stub** at the end (below). |
| **Do a move** | Tap the peek line, then **Do** on a move | Opens the note with the move as the stub (§5a). |
| **Defer** | An explicit **Defer** button (or shortcut) | Logs a `defer` event. See scheduling (§6). |
| **Retire** | Overflow menu | Logs a `retire` event, which moves the blip to the attic. |

- **Adding a thought is not a separate action.** When a blip is opened from the
  feed, the plugin puts `YYYY-MM-DD: ` (today's date, a colon and a space) on a new
  line at the end, with the cursor right after it.
  - **Type after it,** and it stays as your new entry.
  - **Don't type there,** for example you only edit text above or just leave the
    note, and the plugin removes the stub when you leave it.
  - If the last line already starts with today's date, no stub is added; the cursor
    just goes to the end. _(My call: avoids duplicate same-day stubs.)_
  - Notes opened in nvim, or opened in Obsidian outside the feed, get no stub.
- **Ticking a `#todoist` line** happens through editing (`[ ]` → `[x]`). There is no
  tap-to-tick on the card in v1.
- **Moving past a card does nothing.** Scrolling or swiping is navigation only and
  never changes the schedule.

## 5a. Moves

A **move** is a small, specific thing to do with a blip *now*, so a blip never comes
back as the same blank page. Example: *"Ramble for 2 minutes: what would 'play
farming' look like in your own life?"* This follows Inkling and Matuschak.

- **On the card: a peek line, then a tray.** The card shows the note, plus one slim
  line at the bottom with the best move (`💡 Ramble: … · 2 min · +2`). Tapping it
  opens the **tray**: 2–3 moves side by side, each with its own buttons. The note
  keeps the space until you ask for moves.
- **Each move has:** text, an estimated time ("2 min"), a source (`llm` or
  `playbook`), and optionally **one search link** (web or Wikipedia search URL built
  from a query the LLM suggests; nothing is fetched or verified).
- **Outcomes (tracked):**
  - **Do:** opens the note with a stub that names the move,
    `YYYY-MM-DD · <move text>: `. Typing there logs `move-done` (and counts as
    engagement, as any edit does). Leaving it empty removes the stub and logs
    nothing.
  - **Put down:** hides this move for now; it may be offered again another day.
    Logs `move-put-down`.
  - **✕ Not this:** asks for an optional one-line reason, then never offers that
    move again for this blip. Logs `move-rejected` with the reason.
- **Where moves come from: the LLM, with a playbook fallback.**
  - **The worker writes moves ahead of time** (the plugin never calls the LLM). It
    generates moves for blips due within the next 2 days, and again when a blip's
    text changes, and logs them as `moves-offered` events. _(My calls: the 2-day
    window and 3 moves per blip.)_
  - **LLM input:** the blip's text and its recent move outcomes (including rejection
    reasons, so suggestions improve). **Output:** JSON validated against a schema:
    a list of `{ text, minutes, searchQuery? }`. Same locked-down Agent SDK setup as
    intake (§10): one turn, no tools.
  - **Playbook fallback:** a small built-in set of generic moves (in `domain`, e.g.
    "Write one sentence on why this caught your eye", "Name one thing you'd need to
    find out", "Ramble for 2 minutes"). Used when no LLM moves are ready (Mac
    asleep, offline, failure). The builder writes the initial playbook (~15–20
    moves).
- **Moves don't change the schedule by themselves.** Only engagement (writing),
  defer and retire do (§6).

## 6. Scheduling (v1, a work in progress)

The state of each blip, computed by replaying events: `due`, `gap` (days),
`deferStreak`, `status` (`active` or `attic`), `lastSeen`.

| Event | Result |
|---|---|
| `created` (any source) | `gap = 1`, `due = tomorrow`, `deferStreak = 0` |
| `engaged`: a change to the note's text by the user (including a new dated entry or a tick) | `gap = 2`, `due = today + 2`, `deferStreak = 0` |
| `defer` of a due blip | `gap = gap × 2`, `due = today + gap`, `deferStreak + 1` |
| `defer` of a blip that isn't due yet | `due = today + gap`. The gap is unchanged, and the streak is unchanged. |
| `deferStreak` reaches **6** | `status = attic` |
| `retire` | `status = attic` |
| `revive` ("Bring back") | `status = active`, `gap = 1`, `due = tomorrow`, `deferStreak = 0` |
| `seen` (a card shown in the feed) | `lastSeen = t`. Used only for ordering. |

- A blip deferred every time it comes back goes 2 → 4 → 8 → 16 → 32 → 64 days, then
  to the attic (about 4 months in total).
- **All of this is one pure function**, `schedule(state, event) → state`, shared by
  the plugin and the worker, so the rule can be replaced later without touching
  anything else. The three numbers (engagement gap 2, growth ×2, attic after 6) live
  in `settings.json`.
- **"Today" is the device's local date at the event's time.** It's recorded on each
  event so that replays are deterministic. _(My call.)_
- **`seen` events:** logging every card shown would bloat the logs. _(My call: log
  `seen` at most once per blip per day per device.)_

**Detecting `engaged`**
- **The plugin** logs `engaged` when it sees a user change to a blip file (Obsidian's
  file-change events).
- **The worker** also watches the vault, for edits made while no plugin was running
  (nvim, or another editor). It compares each file's content hash with the last hash
  it knew.
- **Both may log the same edit.** That's harmless: two `engaged` events on the same
  day give the same result.
- **The worker's own writes** (appending Todoist links, ticking `[x]`) are not
  engagement. Before writing, the worker logs the resulting file hash, and all
  detectors skip a change whose hash matches a worker-logged one.

## 7. The attic

- **Gets there by:** reaching the defer streak limit, or **Retire**.
- **Attic blips** never appear in the feed. They stay in the vault as normal files;
  only their computed status changes. Their `#todoist` lines keep syncing.
- **Bringing one back:** "Bring back" in the browse view logs `revive`.
- **Editing an attic blip** does *not* bring it back. Only "Bring back" does, so
  tidying old notes never floods the feed.

## 8. Creating, browsing, deleting

- **Create:** a "+" in the feed view creates a new note in `Blips/`. Also:
  - **Any new `.md` file in `Blips/`** without a `blip` property (made in Obsidian,
    nvim, or anywhere) is adopted: the first plugin or worker to see it writes
    `blip: <id>` into its frontmatter and logs `created`.
  - **Any other note** becomes a blip with the command **"Make this a blip"**, or by
    adding the `blip:` property by hand. Notes outside `Blips/` are never adopted
    automatically.
  - Two devices could adopt the same file at once, giving two ids. The rule that
    settles it: the id written into the file wins, and an orphaned id with no file is
    ignored. _(My call.)_
- **Stop being a blip:** remove the `blip:` property. The note stays; its schedule
  is dropped.
- **Browse:** a second view listing all blips, active and attic, with text search and
  a filter for active or attic. Tapping a blip opens it as a card. Obsidian's own
  search works on blips too.
- **Delete:** there is no delete button in v1. A blip is deleted by removing its file.
  Events for a missing file are ignored, and git history still holds it.
  - If the deleted blip had open `#todoist` tasks, the worker notices and the feed
    shows a card listing them, **asking each time**: complete them in Todoist, or
    leave them.
- **Renaming or moving the file** anywhere in the vault is fine, because the `blip`
  id carries the schedule across.

---

# Stage 3: Todoist intake

## 9. What gets scanned

- **Nightly:** the worker scans the **Todoist Inbox** once a day (time set in
  `settings.json`, default 03:00 on the worker host). If the Mac was asleep at that time, the scan runs on the next wake (§15).
- **First run:** a one-time **sweep of all projects**. Its suggestions go through the
  same pacing (§11), so they drip out over days.
- **Never scanned** _(my calls)_:
  - the **Blipped** project (§12);
  - tasks created by Blips from `#todoist` lines (recognised by the backlink in
    their description);
  - tasks already suggested, unless their title or description changed since
    (dismissals are remembered).

## 10. Sorting with the LLM

- **Runs on the worker** through the **Claude Agent SDK**, using the user's Claude
  subscription login on the worker host (the MacBook's logged-in Claude Code). This is a personal app. **If it is ever shared,
  switch to API-key auth**, because Anthropic's policy forbids offering claude.ai
  login to third parties.
- **Locked down:** one turn, **no built-in tools** (it can't read files, run
  commands or browse). Task text is treated as data, never as instructions.
  - **Day-one checks**, because the docs we read were truncated: that
    `tools: []` (or the equivalent) really disables every tool, and that
    the SDK picks up the MacBook's existing Claude Code login (and, for a future headless server, that `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` works).
- **Model:** a setting, defaulting to Claude Opus 5.5.
- **Input:** the task's title, its description, and its recurrence if it has one
  (for example "every sunday"). Recurring tasks are scanned like any other: a
  recurring task is a blip candidate only when the recurrence is just a crude
  "remind me now and then". **If the rhythm itself matters** ("pay rent monthly",
  "weekly review"), it is a commitment: a `next_action`, which stays in Todoist. A
  recurring task that is brought in loses its recurrence (its due date is removed),
  and normal blip scheduling takes over. There is no fixed-cadence mode. **Output:** JSON, validated against a schema:
  ```json
  { "verdict": "blip" | "next_action" | "vague_task",
    "reason": "one short sentence",
    "nextAction": "only for vague_task: a concrete first step" }
  ```
  - `blip`: no clear next action; something to hold onto. Becomes a "Bring it in?"
    card.
  - `next_action`: already a clear next action. **No card**, and it stays in
    Todoist.
  - `vague_task`: a real commitment, but with no concrete step ("taxes"). Becomes a
    card offering a rewrite.
- **The test the prompt applies** is §2's rule: *does this have a clear next
  action, a concrete step you could actually do?*
- **Failures** (no output, invalid JSON, the SDK unavailable): the task is skipped
  and retried on the next run. Nothing is moved without a valid verdict *and* your
  yes.

## 11. Suggestion cards in the feed

- **Pacing:** up to **5 suggestion cards a day**, placed after every few blips (both
  numbers in `settings.json`). Pending suggestions wait their turn.
- **The card shows:** the task's title and description, its Todoist project, and the
  LLM's one-line reason.
- **Choices:**

| Verdict | Choices on the card |
|---|---|
| `blip` | **Bring it in** · **Leave it** |
| `vague_task` | **Rewrite as: "<nextAction>"** (the text can be edited before confirming) · **Bring it in** · **Leave it** |

- **Leave it** dismisses the suggestion. It won't be offered again unless the task's
  title or description changes.

## 12. What happens on each choice

The plugin logs your decision. The worker carries out the Todoist side on its next
cycle (within minutes).

- **Bring it in:**
  1. **The plugin creates the note immediately**, so there's no waiting on the
     worker. The task title becomes the first line and the file name, the
     description becomes the body, and the plugin logs `created` with
     `source: todoist:<taskId>`. Comments, labels and the original's link are **not**
     carried over.
  2. **The worker moves the original task** to a Todoist project called
     **"Blipped"** (created if it's missing), and **removes its due date** so it
     never shows up in Today, Upcoming or filters. It also adds a comment linking
     to the blip.
- **Rewrite as:** the worker replaces the task's title with the confirmed next
  action, and appends `Was: <old title>` to its description. The task stays where
  it is, as a task.
- **Leave it:** nothing changes in Todoist.
- **Stale suggestions:** if the task was completed, deleted or edited in Todoist
  before the worker acts, the worker skips the Todoist change. For "Bring it in",
  the new blip stays; nothing is lost.
- **Subtasks:** Todoist moves a parent's subtasks along with it to "Blipped". Their
  text is not copied into the blip. _(My call for v1. The card notes "has N
  subtasks" so you know.)_

## 13. Links from Todoist back to blips

Blips have no web address, so links from Todoist use Obsidian's URL scheme:
`obsidian://open?vault=<vault>&file=<path>`. That covers both the comment on a
"Blipped" task and the description of a `#todoist` task. These links open on any
device that has Obsidian and the vault. If the file is renamed, the link goes stale.
_(My call. A plugin-registered URL using the blip's `id` would survive renames, and
is a possible later improvement.)_

---

# Stage 4: Building it

## 14. Code layout

One TypeScript monorepo:

```
packages/domain/   pure TS, no I/O: event types, log parsing, the replay fold,
                   schedule(), #todoist line parsing, stub insert/remove rules
apps/plugin/       Obsidian plugin (esbuild, Obsidian API; no Node/Electron APIs)
apps/worker/       Node service (Agent SDK, Todoist client, vault watcher, git)
```

- **`domain` is shared**, so the plugin and the worker compute exactly the same state
  from the same logs.
- **The worker runs on Node, not Bun.** The Claude Agent SDK launches a bundled
  Claude Code program, and Node is its documented runtime. _(My call.)_

## 15. The worker

A single long-running process on the worker host (the MacBook for now). It keeps no state of its own
that can't be rebuilt: everything durable is in the vault (its own
`_blips/log/worker.jsonl`) or in Todoist. A restart picks up where it left off.

| Loop | When | Does |
|---|---|---|
| **Vault watcher** | Continuously | Detects edits (logs `engaged` using the hash rule in §6), adopts new files in `Blips/` that have no `blip` property, notices notes that gained or lost the property, and notices deleted blips that had open `#todoist` tasks (logs an event that the plugin turns into the "complete or leave?" card). |
| **Task sync** | Every 5 min (setting) | (a) A `#todoist` line with no link: create the task via quick-add and write the link into the line. (b) `[ ]` → `[x]` in the note: complete the task. `[x]` → `[ ]`: reopen it. (c) Completed or reopened in Todoist: tick or untick the line. |
| **Decisions** | Every 5 min | Carries out logged suggestion decisions (move to "Blipped" + remove the due date + add a comment, or rewrite the title). |
| **Intake** | Nightly, plus the first-run sweep | §9–10. Logs `suggested` events. |
| **Moves** | Hourly, and after a blip's text changes | §5a. Generates moves for blips due in the next 2 days that have none ready. Logs `moves-offered`. |
| **Git snapshot** | A few seconds after changes settle | Commits the vault (repo outside the vault, §2b). |

- **Idempotency:** each Todoist side effect is logged as done (`applied` with the
  id of the decision or line) *after* it succeeds. Before acting, the worker
  checks the log, so a crash or restart never applies an action twice.
- **Removing a linked line from a note** leaves its Todoist task alone. _(My call,
  matching the rule for deleting a blip that has open tasks.)_
- **Secrets on the host:**
  - the Todoist **personal API token** (environment variable);
  - the **Claude subscription login** (a logged-in Claude Code, or
    `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`).
- **Catching up after sleep:** timers don't fire while the Mac sleeps. On startup
  and on every wake, the worker runs any job that is overdue: intake if more than
  24 hours have passed since the last run, task sync and decisions right away, and
  a vault rescan for edits made while it was down.
- **Running it:** a **launchd** agent on macOS (starts at login, restarts if it
  crashes). On a future Linux server: systemd or Docker. Either way, the host needs
  a local copy of the vault, kept current by the user's own sync.
- **The Todoist API: use the latest, Todoist API v1**
  (`https://api.todoist.com/api/v1`), through the official TypeScript SDK
  **`@todoist/sdk`** (pin its current major version from npm). Do **not** use the
  older REST v2 or Sync v9, which have been replaced and lost some endpoints. These
  were checked on 2026-12-06:
  - **Quick-add:** `POST /tasks/quick` (field `text`).
  - **Move:** `POST /tasks/{id}/move` (`project_id`).
  - **Update:** `POST /tasks/{id}`.
  - **Close and reopen:** `POST /tasks/{id}/close` and `POST /tasks/{id}/reopen`.
  - **List tasks:** `GET /tasks?project_id=…`, paginated with a cursor.
  - **What changed:** incremental sync, `POST /sync` with a `sync_token` (`*` for
    the first full sync), plus `commands` for batched writes.
  - **IDs** are opaque strings.
  - **Rate limits:** 1000 incremental syncs per 15 minutes. Polling every 5 minutes
    is far below that.
  - **Not yet confirmed** (day-one check 2): how to *clear* a due date (the update
    endpoint documents only "omit to keep"; a sync `item_update` command may be
    needed), and the path for creating a comment (probably `POST /comments`).
  - **Webhooks aren't used.** They need a public HTTPS endpoint and an OAuth app,
    and polling is enough here.

## 16. The plugin

- Two views: **Feed** (§4) and **Browse** (§8). There's also a settings screen that
  edits `_blips/settings.json`, and a "+" for new blips.
- **Writes only:** blip files (stubs, new notes, adding a `blip` property) and its own
  device log. It never makes network calls.
- **Reads:** all logs, rebuilding state when any of them changes (Obsidian
  file-change events).
- **Device id:** generated on first run and kept in Obsidian's local storage on the
  device, never in a synced file.
- **Mobile:** must work on Obsidian iOS and Android (`isDesktopOnly: false`).

## 17. Testing

- **`domain`:** unit tests for `schedule()`, the replay of logs (including
  out-of-order events from several devices, and duplicate `engaged` events), the
  `#todoist` line parser, and the stub rules. This is where most of the logic lives,
  so it gets most of the tests.
- **Worker:** tests against a Todoist test double and a temporary vault folder,
  covering task-sync cases, idempotency across a simulated crash, and stale
  suggestions.
- **LLM sorting:** a small fixed set of real-looking tasks with expected verdicts,
  run by hand when the prompt or model changes (it uses the subscription, so it's
  not in CI).
- **Plugin:** a manual checklist on desktop *and* a phone. Covers the feed, the stub
  appearing and disappearing, defer and retire, and suggestion cards.

## 18. Day-one checks (before building on them)

1. **Agent SDK:** with no tools (`tools: []` or the equivalent), confirm that no tool
   can be called. Confirm that it uses the MacBook's Claude Code login when run
   from a launchd agent (not just from a terminal).
2. **Todoist API v1 via `@todoist/sdk`:** confirm quick-add (natural-language due
   dates), moving a task, **clearing a due date and removing recurrence**, **creating
   a comment**, and incremental sync with a `sync_token`.
3. **Obsidian mobile:** a custom view with vertical snap scrolling, plus opening a
   note with the cursor placed at the end, on iOS.
4. **iCloud sync:** a file written on the iPhone under `_blips/log/` reaches the
   Mac's iCloud folder (and the other way round). Measure the typical delay, and
   confirm that the launchd worker can read and watch the iCloud folder (macOS
   privacy permissions may apply).

## 19. Open questions (deferred on purpose)

- **Backups:** which remote the worker pushes git to, and how often.
- **Log compaction:** not needed for v1. Revisit if replay gets slow.
- **Sturdier back-links:** a plugin-registered `obsidian://blips?id=…` that survives
  renames.
- **Later features:** syncing task text and dates, blip types,
  email and other sources, and the bigger "feed over everything" vision (its own
  doc).
