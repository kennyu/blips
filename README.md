# Blips

> **Keep what catches your attention, and give it somewhere to grow.**

Blips is a calm, local-first **Obsidian plugin** (desktop + iOS mobile) paired with a **Linux/macOS single-binary background worker** (`bun build --compile`) that resurfaces living Markdown notes in a vertical snap-scroll feed.

See [docs/superpowers/specs/2026-12-06-blips-design.md](docs/superpowers/specs/2026-12-06-blips-design.md) for the full design.

## Features (v1)

- **Plain Markdown notes:** any note with `blip: <id>` in YAML frontmatter (or dropped in `Blips/`) is a blip. Notes stay clean and freeform; dated entry stubs are off by default (toggleable in Settings).
- **Calm vertical Feed:** Reels-style vertical snap scroll inside Obsidian on iPhone and desktop. No overdue counts, red badges, or streaks.
- **Spaced-out deferrals:** engaging with a blip (editing, ticking a todo, or completing a move) keeps it close (`+2d`); tapping **Defer** backs it off (`gap × 2`) until it drifts gently to the **Attic** after 6 consecutive defers.
- **Simple Markdown todos:** tap `- [ ]` checkboxes directly on Feed cards without opening the editor, or work through open todos in **Browse → Todos** linked back to each blip.
- **Moves:** a slim peek line (`💡 <move> · +2`, estimated duration hidden by default) expands into a tray with **Do / Put down / ✕ Not this (reason)**. Ships with 18 built-in playbook moves offline, upgraded with tailored Claude moves via the worker.
- **Conflict-safe per-device event logs:** each device and the worker append only to `_blips/log/<deviceId>.jsonl`; state is deterministically replayed by the shared `@blips/domain` package. Sync conflict copies surface a "Two copies of this blip" card in the Feed.
- **Single-binary worker (`blips-worker`):** compiled with `bun build --compile` for Linux & macOS. Watches the vault, adopts `Blips/` notes, detects external edits (`nvim`, scripts), generates tailored moves via `claude -p` (subscription login, zero tools, strict JSON schema, overage billing guard), and optionally commits snapshots to an external `--git-dir`.

## Monorepo Layout

```text
packages/domain/   Zero-I/O TypeScript core (events, replay, schedule, feed, markdown, stubs, playbook moves)
apps/plugin/       Obsidian plugin (esbuild, isDesktopOnly: false)
apps/worker/       Single-binary background worker (vault watcher, claude -p moves, optional external git)
deploy/            Linux systemd user unit & macOS launchd LaunchAgent templates
scripts/           Plugin deployment helper
```

## Build & Test

Requires [Bun](https://bun.sh) (`>= 1.3`).

```bash
bun install
bun run typecheck
bun run test
bun run build          # builds apps/plugin/main.js and dist/blips-worker
```

Cross-compile the standalone worker binary for Linux or macOS:

```bash
bun run --cwd apps/worker build:linux-x64
bun run --cwd apps/worker build:macos-arm64
bun run --cwd apps/worker build:macos-x64
```

## Installing the Obsidian Plugin (Desktop & iPhone)

Deploy the built plugin directly into your vault:

```bash
bun run deploy:plugin -- /path/to/your/vault
```

Then enable **Blips** under **Settings → Community plugins**.

### Obsidian Sync Setup (Desktop ↔ iPhone ↔ Headless Linux)

1. In Obsidian desktop/iPhone **Settings → Sync**, enable **Sync all other types** so `_blips/log/*.jsonl` and `_blips/settings.json` sync across devices.
2. If running headless on Linux/WSL with the official Obsidian Headless CLI (`ob`):
   ```bash
   pnpm add -g obsidian-headless
   ob login
   ob sync-setup --vault "Your Vault Name"
   ob sync-config --file-types image,audio,video,pdf,unsupported
   ob sync --continuous
   ```

## Running the Worker (`blips-worker`)

1. Make sure Claude Code is logged in on the worker host:
   ```bash
   claude auth login
   ./dist/blips-worker check --vault /path/to/your/vault
   ```
2. Run a single pass or start continuously:
   ```bash
   # Single scan + move generation pass
   ./dist/blips-worker run --vault /path/to/your/vault --once

   # Continuous watcher (optionally with external git snapshots outside the vault)
   ./dist/blips-worker run --vault /path/to/your/vault --git-dir ~/.local/share/blips-vault.git
   ```
3. To run automatically in the background, copy `dist/blips-worker` to `~/.local/bin/blips-worker` and use:
   - **Linux:** [deploy/blips-worker.service](deploy/blips-worker.service) (`~/.config/systemd/user/`)
   - **macOS:** [deploy/com.blips.worker.plist](deploy/com.blips.worker.plist) (`~/Library/LaunchAgents/`)
