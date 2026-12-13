import { afterEach, describe, expect, test } from "bun:test";
import { extractBlipId, parseEventLog, type MoveItem } from "@blips/domain";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeBillingGuardError, type MoveGenerator } from "../src/claude";
import { GitSnapshotter } from "../src/git-snapshot";
import { BlipsWorker } from "../src/worker";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("BlipsWorker integration", () => {
  test("adopts inbox notes, generates moves once per content hash, and detects external edits", async () => {
    const vault = await makeTempDir("blips-vault-");
    await mkdir(join(vault, "Blips"), { recursive: true });
    const notePath = join(vault, "Blips", "sourdough.md");
    await writeFile(notePath, "# Sourdough\n\nTry 75% hydration next weekend.\n", "utf8");

    let llmCalls = 0;
    const stubGenerator: MoveGenerator = {
      async generateMoves({ blipId }) {
        llmCalls++;
        const moves: MoveItem[] = [
          { id: `llm-${blipId}-${llmCalls}`, text: `Tailored move #${llmCalls}`, source: "llm" },
        ];
        return moves;
      },
    };

    const worker = new BlipsWorker({
      vaultPath: vault,
      enableLlm: true,
      lookaheadDays: 2,
      moveGenerator: stubGenerator,
      logger: () => {},
    });

    // Run 1: adopts sourdough.md (due tomorrow, within 2-day lookahead) and generates moves
    const r1 = await worker.runOnce({ today: "2026-12-13" });
    expect(r1.scan.adopted).toBe(1);
    expect(r1.scan.externalEdits).toBe(0);
    expect(r1.movesGenerated).toBe(1);
    expect(llmCalls).toBe(1);

    const adoptedContent = await readFile(notePath, "utf8");
    const blipId = extractBlipId(adoptedContent);
    expect(blipId).not.toBeNull();

    // Run 2: same content -> no new adoption, no external edit, no duplicate LLM call!
    const r2 = await worker.runOnce({ today: "2026-12-13" });
    expect(r2.scan.adopted).toBe(0);
    expect(r2.scan.externalEdits).toBe(0);
    expect(r2.movesGenerated).toBe(0);
    expect(llmCalls).toBe(1);

    // Simulate external edit (e.g. nvim)
    await writeFile(notePath, `${adoptedContent}\nAdded rye starter note.\n`, "utf8");

    // Run 3: detects external edit -> logs engaged AND regenerates moves because content hash changed
    const r3 = await worker.runOnce({ today: "2026-12-13" });
    expect(r3.scan.externalEdits).toBe(1);
    expect(r3.movesGenerated).toBe(1);
    expect(llmCalls).toBe(2);

    // Verify worker.jsonl contains expected events
    const rawLog = await readFile(join(vault, "_blips", "log", "worker.jsonl"), "utf8");
    const { events, errors } = parseEventLog(rawLog);
    expect(errors).toHaveLength(0);
    const eventTypes = events.map((e) => e.event);
    expect(eventTypes).toContain("worker-write");
    expect(eventTypes).toContain("created");
    expect(eventTypes).toContain("moves-offered");
    expect(eventTypes).toContain("engaged");
  });

  test("stops batch immediately if ClaudeBillingGuardError is thrown", async () => {
    const vault = await makeTempDir("blips-billing-");
    await mkdir(join(vault, "Blips"), { recursive: true });
    await writeFile(join(vault, "Blips", "a.md"), "Note A\n", "utf8");
    await writeFile(join(vault, "Blips", "b.md"), "Note B\n", "utf8");

    let calls = 0;
    const billingFailGenerator: MoveGenerator = {
      async generateMoves() {
        calls++;
        throw new ClaudeBillingGuardError("overage detected");
      },
    };

    const worker = new BlipsWorker({
      vaultPath: vault,
      moveGenerator: billingFailGenerator,
      logger: () => {},
    });

    const report = await worker.runOnce({ today: "2026-12-13" });
    expect(report.billingGuardTripped).toBe(true);
    expect(calls).toBe(1); // Aborted immediately after first blip
  });

  test("GitSnapshotter stores repo outside vault with no .git inside vault", async () => {
    const vault = await makeTempDir("blips-git-vault-");
    const gitDir = await makeTempDir("blips-git-repo-");
    await writeFile(join(vault, "note.md"), "# Hello\n", "utf8");

    const snapshotter = new GitSnapshotter(vault, gitDir);
    const committed1 = await snapshotter.snapshot("initial");
    expect(committed1).toBe(true);

    // Second snapshot with no changes returns false
    const committed2 = await snapshotter.snapshot("no-op");
    expect(committed2).toBe(false);

    // Vault itself must NOT contain a .git folder
    const vaultDotGit = await readFile(join(vault, ".git")).catch(() => null);
    expect(vaultDotGit).toBeNull();
  });
});
