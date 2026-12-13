#!/usr/bin/env bun
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { checkClaudeAuth } from "./claude";
import { VaultStore } from "./vault";
import { BlipsWorker } from "./worker";

const VERSION = "0.1.0";

function printHelp(): void {
  console.log(`blips-worker ${VERSION} — single-binary background worker for Blips (Linux & macOS)

Usage:
  blips-worker run --vault <path> [options]
  blips-worker check --vault <path>

Commands:
  run      Watch the vault, adopt Blips/ notes, detect external edits, and generate moves via claude -p
  check    Verify vault state, replay event logs, and check \`claude auth status\`

Options:
  --vault <path>          Path to your Obsidian vault (or set BLIPS_VAULT env var)
  --once                  Run a single scan + moves cycle and exit
  --no-llm                Disable Claude move generation (watch/adopt/git only)
  --git-dir <path>        Enable external-dir git snapshots stored at <path> (outside the vault)
  --lookahead-days <n>    Generate moves for blips due within <n> days (default: 2)
  --poll-seconds <n>      Fallback poll interval in seconds (default: 60)
  --moves-minutes <n>     Periodic move generation interval in minutes (default: 60)
  -h, --help              Show this help
  -v, --version           Show version
`);
}

interface ParsedArgs {
  command: "run" | "check" | "help" | "version";
  vault?: string;
  once: boolean;
  noLlm: boolean;
  gitDir?: string;
  lookaheadDays: number;
  pollSeconds: number;
  movesMinutes: number;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const result: ParsedArgs = {
    command: "help",
    vault: process.env.BLIPS_VAULT,
    once: false,
    noLlm: false,
    lookaheadDays: 2,
    pollSeconds: 60,
    movesMinutes: 60,
  };

  let i = 0;
  if (argv[0] && !argv[0].startsWith("-")) {
    const cmd = argv[0];
    if (cmd === "run" || cmd === "check") {
      result.command = cmd;
      i = 1;
    } else if (cmd === "help") {
      result.command = "help";
      return result;
    } else {
      throw new Error(`Unknown command: ${cmd}`);
    }
  }

  for (; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "-h":
      case "--help":
        result.command = "help";
        return result;
      case "-v":
      case "--version":
        result.command = "version";
        return result;
      case "--vault":
        result.vault = argv[++i];
        break;
      case "--once":
        result.once = true;
        break;
      case "--no-llm":
        result.noLlm = true;
        break;
      case "--git-dir":
        result.gitDir = argv[++i];
        break;
      case "--lookahead-days":
        result.lookaheadDays = Number.parseInt(argv[++i] ?? "2", 10);
        break;
      case "--poll-seconds":
        result.pollSeconds = Number.parseInt(argv[++i] ?? "60", 10);
        break;
      case "--moves-minutes":
        result.movesMinutes = Number.parseInt(argv[++i] ?? "60", 10);
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }
  }

  return result;
}

async function assertVaultDir(vaultPath: string): Promise<string> {
  const abs = resolve(vaultPath);
  const info = await stat(abs).catch(() => null);
  if (!info || !info.isDirectory()) {
    throw new Error(`Vault directory not found: ${abs}`);
  }
  return abs;
}

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));

  if (parsed.command === "help") {
    printHelp();
    return;
  }

  if (parsed.command === "version") {
    console.log(VERSION);
    return;
  }

  if (!parsed.vault) {
    throw new Error("Missing --vault <path> (or BLIPS_VAULT environment variable).");
  }

  const vaultPath = await assertVaultDir(parsed.vault);

  if (parsed.command === "check") {
    const store = new VaultStore(vaultPath);
    const summary = await store.scan();
    const auth = await checkClaudeAuth(store.settings.claudeCommand);

    console.log(`Vault:      ${vaultPath}`);
    console.log(`Blips:      ${summary.totalBlips} total (${summary.activeBlips} active, ${summary.atticBlips} attic, ${summary.dueBlips} due)`);
    console.log(`Adopted:    ${summary.adopted} new inbox file(s)`);
    console.log(`Claude CLI: ${store.settings.claudeCommand} (model: ${store.settings.claudeModel})`);
    console.log(`Auth:       ${auth.ok ? "OK" : "NOT READY"} — ${auth.details}`);
    if (!auth.ok) {
      process.exitCode = 1;
    }
    return;
  }

  const worker = new BlipsWorker({
    vaultPath,
    enableLlm: !parsed.noLlm,
    lookaheadDays: Number.isFinite(parsed.lookaheadDays) ? parsed.lookaheadDays : 2,
    pollSeconds: Number.isFinite(parsed.pollSeconds) ? parsed.pollSeconds : 60,
    movesMinutes: Number.isFinite(parsed.movesMinutes) ? parsed.movesMinutes : 60,
    gitDir: parsed.gitDir ? resolve(parsed.gitDir) : undefined,
  });

  if (parsed.once) {
    const report = await worker.runOnce({ includeMoves: !parsed.noLlm });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const shutdown = () => {
    worker.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await worker.start();
}

main().catch((err) => {
  console.error(`[blips-worker] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
