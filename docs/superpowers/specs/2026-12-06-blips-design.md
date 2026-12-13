# Blips: design (v1)

_Status: v1 implemented across Slices 1–3 (Obsidian Sync + simple Markdown todos + Linux/macOS single-binary worker via `claude -p`)._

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

When concrete next actions emerge from a blip, they stay right inside the note as simple
Markdown checkboxes (`- [ ] ...`), tickable directly from the feed or collected in the
Browse view's **Todos** tab.

**A good session:** you put your phone down feeling the time went into moving something
forward, not into clearing a backlog.

**What it isn't:** a guilty to-do list, an inbox to empty, or a feed to kill time.

**Inspiration:** Andy Matuschak, "Towards scalable blip cultivation" (2024) and
"Evergreen notes" (notes.andymatuschak.org/z5E5QawiXCMbtNtupvxeoEX), on notes that
accumulate over time. Also Alexander Fink's Inkling
(github.com/alexanderjfink/inkling). We borrow ideas from both, not code. "Blip" is
borrowed from Matuschak. The per-device event logs (§2b) follow Inkling's approach.

## 2. Core concepts

- **Blip:** a living note for anything you want to keep coming back to. It is **an
  editable note with shortcuts**:
  - One Markdown file you can rewrite at any time, in Obsidian or nvim.
  - **Dated entries:** opening a blip from the feed puts today's date and a colon at
    the end, with the cursor ready. If you type, it stays; if you don't, it
    disappears.
  - **History (Slice 2, optional):** changes can be snapshotted in an external git
    repo in the background so nothing is ever really lost.
  - **No types in v1.** An article, a question and a recipe are all just text, and
    links in them can be clicked.
- **Simple Markdown todos:** standard Markdown checkbox lines (`- [ ] ...` / `- [x] ...`)
  anywhere inside a blip.
  - No external task manager (no Todoist integration in v1).
  - Checkboxes can be ticked directly on Feed cards (without opening the full editor),
    and ticking a checkbox counts as engagement.
  - The Browse view includes a **Todos** tab listing all open `- [ ]` items across
    blips, with quick tick and jump-to-blip.
- **Feed:** an endless vertical scroll of blip cards inside Obsidian, like Reels.
  Due blips come first.
- **Defer / Skip:** an explicit button. Each defer sends the blip further out.
- **Attic:** where retired blips go. They're out of the feed but searchable and can be
  brought back. Too many defers in a row sends a blip there automatically.
- **Source:** where a blip came from. In v1 that's written by you (in Obsidian, nvim,
  or the feed's "+").

## 2a. Approach: an Obsidian plugin plus a single-binary background worker

```
Phone / laptop                         Local worker host (Linux or macOS)
Obsidian + Blips plugin                blips-worker (single Bun-compiled binary)
 ├─ feed, edit, tick todos, defer       ├─ vault watcher (external edits, auto-adopt)
 ├─ browse (active / attic / todos)     ├─ LLM moves via `claude -p` (subscription)
 └─ reads/writes vault files            ├─ optional external-dir git snapshots
          ▲                             └─ reads/writes the same vault files
          └────── Obsidian Sync ────────┘
```

- **The plugin** runs on Obsidian desktop and iOS mobile (`isDesktopOnly: false`). It
  must not use Node or Electron APIs. **The plugin never calls an LLM or makes network
  calls.** It only reads and writes vault files.
- **The worker** is a **single standalone binary** compiled with `bun build --compile`
  for Linux and macOS, sharing `packages/domain` directly with the plugin. It runs on
  your local machine and is the *only* component that invokes Claude.
- **Sync is Obsidian Sync only for now.** Blips doesn't implement sync.
  - **Requirement:** enable Obsidian Sync's **"Sync all other types"** option so
    `_blips/log/*.jsonl` and `_blips/settings.json` sync between desktop and iPhone.
  - **The state folder is visible (`_blips/`), not hidden,** because sync tools and
    Obsidian file events skip dot-folders.
- **Offline comes for free:** the feed, editing, ticking todos, defers, retires, and
  playbook moves all work offline. They're just file writes that sync later. Only
  LLM-generated moves wait for the worker.

## 2b. Principle: plaintext wherever possible

**Vault layout**

```
<your vault>/                     (your existing Obsidian vault)
  Blips/                          default home for new blips (an inbox, nothing more)
    what-if-notes-decayed.md      a blip: any note whose frontmatter has `blip: <id>`
  Reading/dawn-of-everything.md   blips can live anywhere; moving them is fine
  _blips/
    log/
      <deviceId>.jsonl            one append-only event log per device and the worker
    settings.json                 tunables (scheduling constants, afterDue, ...)
```

- **A blip is any note with a `blip: <id>` property**, wherever it sits in the vault.
  The `blip` key avoids clashing with other notes' own properties. The id ties a note
  to its schedule, so moving or renaming the note is fine.
- **Notes stay clean.** That one property is the only thing Blips adds to a note.
- **State is an event log, one file per device.** Each device (each plugin install,
  plus the worker) only ever *appends* lines to *its own* log file. No two devices
  write the same file, so Obsidian Sync never sees a conflict there.
  - **Events are facts**, never edited or deleted. For example:
    `{"t":"2026-12-06T09:14:03Z","date":"2026-12-06","dev":"phone-7f3a","blip":"01JF...","event":"defer"}`.
  - **The current state is computed, not stored.** Each reader loads every log,
    sorts the events by `(t, dev)` and replays them through `schedule()` (§6). Any
    device with the same logs gets the same state.
  - **Device id:** generated once per install and stored *locally* on that device
    (Obsidian local storage, not a synced file).
- **`settings.json`** changes rarely, and only from the plugin's settings screen.
- **Conflict copies:** if two files end up with the same `blip` id, the schedule stays
  attached to the original file (non-conflict name, or else older). The feed can show a
  "Two copies of this blip" card opening both files so you can merge by hand.
- **External git snapshots (optional, Slice 2):** if enabled, the worker keeps a git
  repo outside the vault (`git --git-dir=<outside> --work-tree=<vault>`), so the vault
  never contains a `.git` folder.

## 3. Goals, non-goals, anti-goals

**v1 goals**
1. A feed inside Obsidian that works on iPhone (vertical swipe) and desktop.
2. Create and edit blips, with effortless dated entries.
3. Scheduling: blips you engage with stay close; skipped/deferred blips phase out to
   the attic.
4. Simple Markdown todos: tick `- [ ]` checkboxes directly on feed cards and browse
   open todos across blips.
5. Moves: each blip comes back with a few small, specific things to do with it
   (built-in playbook immediately in Slice 1, upgraded with Claude-generated moves in
   Slice 2), with outcomes tracked.
6. Single-binary Linux/macOS worker (`bun build --compile`) using `claude -p`.

**Non-goals for v1 (parked, not rejected)**
- Todoist or other third-party task manager integrations.
- A UI outside Obsidian (web app or native app).
- Blip types with custom card layouts.
- Linking or merging blips, multi-user sharing, email intake.

**Anti-goals**
- **Becoming a guilty to-do list.** No overdue counts, no red badges, no streaks.
- **Silently losing or destroying edits.**
- **Mindless scrolling.**

---

# Stage 2: Behaviour

## 4. The feed

- **Where it lives:** a custom Obsidian view ("Blips feed"), opened from a ribbon
  icon or the command palette. On mobile it opens as a full tab.
- **Layout:** one card fills the view, with vertical snap scrolling (`scroll-snap-type:
  y mandatory`). Vertical avoids colliding with Obsidian mobile's horizontal sidebar
  swipes. Desktop supports keyboard shortcuts (`j`/`k` next/prev, `e` edit, `d` defer).
- **Order of due blips: least recently seen first.** Brand-new (never-seen) blips
  appear first among due blips, followed by oldest `lastSeen`.
- **After the due blips run out (`afterDue` setting):**
  - `soonest` (default): keep going with the blips due soonest.
  - `divider`: show a "You're caught up" divider, then continue as `soonest`.
  - `stop`: the feed ends.
- **No guilt signals:** no overdue counts, no badges, no streaks.
- **Card rendering:** rendered with Obsidian's Markdown renderer. Links are clickable,
  and `- [ ]` / `- [x]` checkboxes can be tapped directly to toggle in the file. Long
  notes collapse with an "Expand" control.

## 5. Card actions (v1)

| Action | How | Effect |
|---|---|---|
| **Edit** | Tap the card body / Edit button (`e`) | Opens the note in Obsidian's editor with a **dated stub** at the end. |
| **Tick todo** | Tap a checkbox on the card | Toggles `[ ]` ↔ `[x]` in the Markdown file and logs `engaged`. |
| **Do a move** | Tap the peek line, then **Do** on a move | Opens the note with the move as the stub (§5a). |
| **Defer / Skip** | Explicit **Defer** button (`d`) | Logs a `defer` event. See scheduling (§6). |
| **Retire** | Overflow menu | Logs a `retire` event, moving the blip to the attic. |

- **Dated entry stubs:** opening a blip from the feed appends `YYYY-MM-DD: ` on a new
  line at the end with the cursor right after it.
  - Type after it and it stays; leave it empty and the plugin removes the stub on close
    or view switch.
  - If the last non-empty line already starts with today's date (`YYYY-MM-DD`), a plain
    tap places the cursor at the end without adding a duplicate stub.
  - Tapping **Do** on a move always appends `YYYY-MM-DD · <move text>: `.
  - Notes opened outside the feed get no stub.

## 5a. Moves

A **move** is a small, specific thing to do with a blip *now*, so a blip never comes
back as the same blank page.

- **On the card: a peek line, then a tray.** The card shows the note plus one slim line
  at the bottom with the best move (`💡 <move text> · +2`). **Estimated time is hidden
  by default** (`showMoveMinutes: false` in settings) to avoid unnecessary clutter.
  Tapping the peek line opens the **tray** with 2–3 moves, each with its own buttons.
- **Each move has:** `id`, `text`, `source` (`llm` or `playbook`), optional `minutes`
  (hidden by default), and optional `searchQuery` (rendered as a search link).
- **Outcomes (tracked):**
  - **Do:** opens the note with `YYYY-MM-DD · <move text>: `. Typing there logs
    `move-done` and `engaged`. Leaving it empty removes the stub and logs nothing.
  - **Put down:** hides this move for today (`move-put-down`); it may return later.
  - **✕ Not this:** asks for an optional one-line reason, then never offers that move
    again for this blip (`move-rejected` with reason).
- **Playbook fallback (Slice 1) + LLM moves (Slice 2):**
  - `packages/domain` ships with ~18 built-in generic playbook moves so the plugin is
    immediately useful offline and without the worker.
  - In Slice 2, the worker generates tailored moves ahead of time for blips due within
    2 days (and after text edits), logging `moves-offered` events.

## 6. Scheduling

The state of each blip, computed by replaying events: `due`, `gap` (days),
`deferStreak`, `status` (`active` or `attic`), `lastSeen`.

| Event | Result |
|---|---|
| `created` | `gap = 1`, `due = tomorrow`, `deferStreak = 0` |
| `engaged` (non-skipped interaction: edit, checkbox tick, move done, or non-skipped view when enabled) | `gap = 2`, `due = today + 2`, `deferStreak = 0` |
| `defer` of a due blip | `gap = gap × 2`, `due = today + gap`, `deferStreak + 1` |
| `defer` of a blip not yet due | `due = today + gap` (gap and streak unchanged) |
| `deferStreak` reaches **6** | `status = attic` |
| `retire` | `status = attic` |
| `revive` ("Bring back") | `status = active`, `gap = 1`, `due = tomorrow`, `deferStreak = 0` |
| `seen` (card shown in feed) | `lastSeen = t` (at most once per blip per day per device) |

- **Engaged = interacting with a blip:**
  - Any edit to the blip file (not written by the worker), tapping a checkbox on a
    card, or completing a move logs `engaged`.
  - Optionally, `engageOnViewWithoutSkip` (boolean setting in `_blips/settings.json`,
    default `false`) can be enabled if you also want viewing a due card and moving on
    without tapping **Defer/Skip** to log `engaged`.
- **Dated entry stubs** are **off by default** (`autoDatedStub: false` in settings) so
  opening a blip from the feed simply opens the note cleanly without inserting
  `YYYY-MM-DD: `. It can be turned on in Settings if you want an inline chronological
  journal inside notes.
- **Pure function:** `schedule(state, event, settings) → state` lives in `packages/domain`,
  shared by the plugin and worker.
- **"Today" is the device's local date (`YYYY-MM-DD`)** recorded on each event so replay
  is deterministic across timezones.

## 7. The attic

- Reached by hitting `deferStreak = 6` or tapping **Retire**.
- Attic blips stay in the vault as normal Markdown files, hidden from the feed.
- "Bring back" in Browse logs `revive`. Editing an attic blip does *not* revive it.

## 8. Creating, browsing, deleting

- **Create:** "+" in the feed creates a new note in `Blips/` with a fresh `blip: <id>`
  frontmatter property and logs `created`.
- **Auto-adopt in `Blips/`:** any new `.md` file in `Blips/` without `blip:` gets
  assigned one automatically by the first plugin or worker that sees it.
- **Manual opt-in/out:** command **"Make this a blip"** adds `blip: <id>` to any note
  anywhere in the vault; removing `blip:` drops it from Blips without deleting the note.
- **Browse view:** three tabs — **Active**, **Attic**, and **Todos** (all open `- [ ]`
  items across active blips, with inline tick and jump-to-blip), plus text search.
- **Delete:** delete the file normally; events for missing files are ignored.

---

# Stage 3: Worker & Claude Integration (Slice 2)

## 9. Single-binary worker (`apps/worker`)

- Compiled with `bun build --compile` for Linux and macOS (single executable, no runtime
  install required on the target machine, shares `packages/domain` directly).
- Keeps no private database: all durable state is in `_blips/log/worker.jsonl` and the
  vault Markdown files.
- **Loops:**
  - **Vault watcher:** detects external edits (nvim, scripts), adopts new files in
    `Blips/`, logs `engaged` when content hash changes (skipping worker-originated hashes).
  - **Moves generator:** periodically and after edits, generates 3 tailored moves for
    blips due within 2 days that lack fresh moves, logging `moves-offered`.
  - **Optional git snapshots:** commits vault changes to an external `--git-dir` after
    edits settle (disabled unless configured).

## 10. Calling Claude (`claude -p` with `pi-claude-code` guardrails)

- Shells out to the local `claude` CLI in non-interactive print mode:
  ```
  claude -p --output-format json --json-schema <moves-schema> \
    --tools "" --no-session-persistence --model <model>
  ```
- **Guardrails (modeled on `earendil-works/pi-claude-code`):**
  - Strip `ANTHROPIC_API_KEY` from the child process environment so requests always use
    the local Claude subscription login (checked via `claude auth status`).
  - Pass `DISABLE_TELEMETRY=1` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
  - Guard against `isUsingOverage` / usage-credit billing errors and abort cleanly
    without retrying into paid overage.
  - Strictly one turn, zero tools (`--tools ""`). Note text is passed as data.
  - Configurable CLI command and model (`settings.json`, default `sonnet`).

---

# Stage 4: Building it (Slice Plan)

## 11. Code layout

One Bun + TypeScript monorepo:

```
packages/domain/   pure TS, zero I/O: event types, JSONL log parsing/replay,
                   schedule(), Markdown frontmatter & checkbox helpers,
                   dated stub rules, conflict detection, built-in playbook moves
apps/plugin/       Obsidian plugin (esbuild, Obsidian API; isDesktopOnly: false)
apps/worker/       Single-binary worker (bun build --compile, vault watcher,
                   claude -p move generator, optional external git snapshots)
```

## 12. Delivery slices

- **Slice 1 (current):** Monorepo scaffold, complete `packages/domain` + unit tests,
  and full `apps/plugin` (Feed with vertical snap scroll, inline tap-to-tick Markdown
  todos, Moves peek/tray with built-in playbook, dated stubs, Defer/Retire, Browse with
  Active/Attic/Todos tabs, `+` create & `Blips/` auto-adopt, Settings tab).
- **Slice 2:** `apps/worker` single binary (Linux/macOS), vault watcher, `claude -p`
  move generation with `pi-claude-code` guardrails, optional external git snapshots.
- **Slice 3:** Conflict-copy feed cards, mobile/iOS polish, packaging scripts & docs.
