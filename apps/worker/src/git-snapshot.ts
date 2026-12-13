import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";

export interface GitCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type GitRunner = (args: string[]) => Promise<GitCommandResult>;

async function defaultGitRunner(args: string[]): Promise<GitCommandResult> {
  const proc = Bun.spawn(["git", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Keeps version history in an external git directory (`--git-dir=<outside> --work-tree=<vault>`)
 * so no `.git` folder ever lives inside the Obsidian vault.
 */
export class GitSnapshotter {
  readonly vaultPath: string;
  readonly gitDir: string;
  private readonly runGit: GitRunner;
  private initialized = false;

  constructor(vaultPath: string, gitDir: string, runner: GitRunner = defaultGitRunner) {
    this.vaultPath = vaultPath;
    this.gitDir = gitDir;
    this.runGit = runner;
  }

  private baseArgs(): string[] {
    return [`--git-dir=${this.gitDir}`, `--work-tree=${this.vaultPath}`];
  }

  async ensureRepo(): Promise<void> {
    if (this.initialized) return;
    await mkdir(this.gitDir, { recursive: true });
    const headPath = join(this.gitDir, "HEAD");
    if (!(await exists(headPath))) {
      const init = await this.runGit(["init", "--bare", this.gitDir]);
      if (init.exitCode !== 0) {
        throw new Error(`git init failed: ${init.stderr.trim()}`);
      }
      await this.runGit([...this.baseArgs(), "config", "core.bare", "false"]);
      await this.runGit([...this.baseArgs(), "config", "core.worktree", this.vaultPath]);
    }
    this.initialized = true;
  }

  async snapshot(message?: string): Promise<boolean> {
    await this.ensureRepo();

    const status = await this.runGit([...this.baseArgs(), "status", "--porcelain"]);
    if (status.exitCode !== 0) {
      throw new Error(`git status failed: ${status.stderr.trim()}`);
    }
    if (status.stdout.trim().length === 0) {
      return false;
    }

    const add = await this.runGit([...this.baseArgs(), "add", "-A"]);
    if (add.exitCode !== 0) {
      throw new Error(`git add failed: ${add.stderr.trim()}`);
    }

    const commitMsg = message ?? `blips snapshot ${new Date().toISOString()}`;
    const commit = await this.runGit([
      ...this.baseArgs(),
      "-c",
      "user.name=Blips Worker",
      "-c",
      "user.email=blips@local",
      "commit",
      "-m",
      commitMsg,
    ]);
    if (commit.exitCode !== 0) {
      // Nothing to commit is non-fatal
      if (/nothing to commit/i.test(commit.stdout + commit.stderr)) {
        return false;
      }
      throw new Error(`git commit failed: ${commit.stderr.trim()}`);
    }
    return true;
  }
}
