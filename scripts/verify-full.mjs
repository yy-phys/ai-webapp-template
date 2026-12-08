import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const rootArg = args.find((a) => a.startsWith("--root="));
const dryRun = args.includes("--dry-run");

const ROOT = path.resolve(
  rootArg ? rootArg.slice("--root=".length) : process.env.HARNESS_ROOT || path.resolve(SCRIPT_DIR, "..")
);
const CONFIG_PATH = path.join(ROOT, "harness.config.json");
const PLACEHOLDER_RE = /\{\{[A-Z0-9_]+\}\}/;

function fail(msg, fix) {
  console.error(`[verify:full] FAIL: ${msg}`);
  if (fix) console.error(`  [FIX] ${fix}`);
  process.exit(1);
}

if (!fs.existsSync(CONFIG_PATH)) {
  fail("harness.config.json が存在しません", "テンプレートの harness.config.json を配置して初期化してください");
}

let config;
try {
  config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
} catch (err) {
  fail(
    `harness.config.json のJSON構文エラー: ${err instanceof Error ? err.message : String(err)}`,
    "harness.config.json の構文を修正してください"
  );
}

const steps = config.verify?.full;
if (!Array.isArray(steps) || steps.length === 0) {
  fail(
    "harness.config.json の verify.full が未設定です",
    "harness.config.json の verify.full に直列実行する検証ステップを配列で設定してください"
  );
}

const startedAll = Date.now();
console.log(`[verify:full] Start${dryRun ? " [dry-run]" : ""}`);

for (let i = 0; i < steps.length; i++) {
  const step = typeof steps[i] === "string" ? { name: `step-${i + 1}`, cmd: steps[i] } : steps[i];
  const name = step?.name || `step-${i + 1}`;
  const rawCmd = step?.cmd;

  if (rawCmd === null || rawCmd === undefined || String(rawCmd).trim() === "" || String(rawCmd).trim() === "該当なし") {
    console.log(`[SKIP] ${name}`);
    continue;
  }

  const cmdText = String(rawCmd).trim();
  if (PLACEHOLDER_RE.test(cmdText)) {
    fail(
      `ステップ '${name}' に未置換のプレースホルダが残っています: ${cmdText}`,
      "harness.config.json の verify.full を実コマンドへ置換してください（不要なステップは null）"
    );
  }

  if (dryRun) {
    console.log(`[DRY-RUN] [${name}] ${cmdText}`);
    continue;
  }

  console.log(`\n[RUN] [${name}] ${cmdText}`);
  const started = Date.now();
  const res = spawnSync(cmdText, {
    cwd: ROOT,
    shell: true,
    stdio: "inherit",
    env: { ...process.env, HARNESS_ROOT: ROOT },
  });
  const sec = ((Date.now() - started) / 1000).toFixed(1);

  if (res.error) {
    fail(`ステップ '${name}' の起動に失敗しました: ${res.error.message}`);
  }
  if (res.status !== 0) {
    fail(
      `ステップ '${name}' が終了コード ${res.status ?? 1} で失敗しました (${sec}s)`,
      `失敗したコマンドを個別確認してください: ${cmdText}`
    );
  }
  console.log(`[PASS] [${name}] (${sec}s)`);
}

const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1);
console.log(`\n[verify:full] All steps passed (${totalSec}s).`);
