#!/usr/bin/env bun
import { copyFile, mkdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const vaultArg = process.argv[2] ?? process.env.BLIPS_VAULT;
if (!vaultArg) {
  console.error("Usage: bun run deploy:plugin -- /path/to/obsidian/vault");
  console.error("   or: BLIPS_VAULT=/path/to/vault bun run deploy:plugin");
  process.exit(1);
}

const vaultPath = resolve(vaultArg);
const vaultInfo = await stat(vaultPath).catch(() => null);
if (!vaultInfo || !vaultInfo.isDirectory()) {
  console.error(`Vault directory not found: ${vaultPath}`);
  process.exit(1);
}

const pluginSrcDir = resolve(import.meta.dir, "../apps/plugin");
const targetDir = join(vaultPath, ".obsidian", "plugins", "blips");
await mkdir(targetDir, { recursive: true });

const files = ["manifest.json", "styles.css", "main.js"];
for (const file of files) {
  const src = join(pluginSrcDir, file);
  const srcInfo = await stat(src).catch(() => null);
  if (!srcInfo) {
    console.error(`Missing built plugin file: ${src} (run \`bun run build:plugin\` first)`);
    process.exit(1);
  }
  await copyFile(src, join(targetDir, file));
}

console.log(`Deployed Blips plugin to ${targetDir}`);
