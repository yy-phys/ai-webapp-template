import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const rootArg = args.find((a) => a.startsWith("--root="));
const baseArg = args.find((a) => a.startsWith("--base="));
const dryRun = args.includes("--dry-run");
const changedMode = args.includes("--changed");
const positional = args.filter((a) => !a.startsWith("--"));
const explicitSlice = positional[0] ?? null;
const baseRef = baseArg ? baseArg.slice("--base=".length) : null;

const ROOT = path.resolve(
  rootArg ? rootArg.slice("--root=".length) : process.env.HARNESS_ROOT || path.resolve(SCRIPT_DIR, "..")
);
const CONFIG_PATH = path.join(ROOT, "harness.config.json");
const PLACEHOLDER_RE = /\{\{[A-Z0-9_]+\}\}/;

const toPosix = (p) => p.split(path.sep).join("/").replace(/^\.\//, "");
const normalizeRelPath = (p) => p.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
const isConfigured = (val) =>
  typeof val === "string" && val.trim().length > 0 && val.trim() !== "該当なし" && !PLACEHOLDER_RE.test(val);

function fail(msg, fix) {
  console.error(`[verify:task] FAIL: ${msg}`);
  if (fix) console.error(`  [FIX] ${fix}`);
  process.exit(1);
}

function validateSliceName(name) {
  if (!/^[a-zA-Z0-9._-]+$/.test(name) || name.includes("..")) {
    fail(
      `不正なスライス名です: "${name}"`,
      "英数字・ドット・ハイフン・アンダースコアのみで構成されたスライス名を指定してください"
    );
  }
}

function runGitLines(gitArgs) {
  const res = spawnSync("git", ["-c", "core.quotepath=false", ...gitArgs], { cwd: ROOT, encoding: "utf8" });
  if (res.error) {
    fail(`git の実行に失敗しました: ${res.error.message}`);
  }
  if (res.status !== 0) {
    return null;
  }
  return res.stdout
    .split(/\r?\n/)
    .map((line) => toPosix(line.trim()))
    .filter(Boolean);
}

function collectChangedFiles() {
  const inside = runGitLines(["rev-parse", "--is-inside-work-tree"]);
  if (!inside || inside[0] !== "true") {
    fail(
      "--changed は Git リポジトリ内でのみ使用できます",
      "Git リポジトリを初期化するか、スライス名を明示指定してください (node scripts/verify-task.mjs <slice>)"
    );
  }

  const files = new Set();
  const addAll = (list) => {
    if (!list) return;
    for (const f of list) files.add(f);
  };

  if (baseRef) {
    const baseDiff = runGitLines(["diff", "--name-only", `${baseRef}...HEAD`]);
    if (baseDiff === null) {
      fail(`ベース参照 '${baseRef}' の差分を取得できませんでした`, "有効なブランチ名またはコミット参照を --base=<ref> に指定してください");
    }
    addAll(baseDiff);
  }

  // Working tree changes (unstaged, staged, untracked)
  addAll(runGitLines(["diff", "--name-only"]));
  addAll(runGitLines(["diff", "--cached", "--name-only"]));
  addAll(runGitLines(["ls-files", "--others", "--exclude-standard"]));

  // If working tree is clean and no --base was given, fall back to latest commit diff
  if (files.size === 0 && !baseRef) {
    const hasPrev = runGitLines(["rev-parse", "--verify", "HEAD~1"]);
    if (hasPrev) {
      addAll(runGitLines(["diff", "--name-only", "HEAD~1..HEAD"]));
    }
  }

  return [...files].sort();
}

function classifyChanges(changedFiles, config) {
  const b = config.boundary ?? {};
  const sliceNorm = isConfigured(b.sliceDir) ? normalizeRelPath(b.sliceDir) : null;
  const slicePrefix = sliceNorm ? `${sliceNorm}/` : null;
  const fullTriggerPrefixes = [b.sharedDir, b.sharedUiDir, b.sharedDomainDir, b.appDir, "scripts/project-checks"]
    .filter(isConfigured)
    .map(normalizeRelPath)
    .filter(Boolean)
    .map((d) => `${d}/`);

  if (Array.isArray(config.verify?.fullTriggerPaths)) {
    for (const p of config.verify.fullTriggerPaths) {
      if (isConfigured(p)) {
        const norm = normalizeRelPath(p);
        if (norm) {
          fullTriggerPrefixes.push(`${norm}/`);
        }
      }
    }
  }

  const manifestFile = config.deps?.manifest === null ? null : (config.deps?.manifest ?? "package.json");
  const fullTriggerExact = new Set([
    "harness.config.json",
    ".github/workflows/ci.yml",
    ".mwgrc",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
    ...(isConfigured(manifestFile) ? [normalizeRelPath(manifestFile)] : []),
  ]);
  const rootConfigRe =
    /^(?:tsconfig(?:\.[^/]+)?\.json|(?:eslint|prettier|vitest|jest|playwright|vite|next|nuxt|svelte|astro|remix|tailwind|postcss|drizzle|prisma)\.config\.[^/]+|biome\.jsonc?|\.eslintrc(?:\.[^/]+)?)$/;
  const authPathRe = /(^|[\/._-])(?:auth|authentication|authorization)([\/._-]|$)/i;

  const fullReasons = [];
  const sliceSet = new Set();

  for (const file of changedFiles) {
    const isExactFull = fullTriggerExact.has(file);
    const isPrefixFull = fullTriggerPrefixes.some((p) => file === p.slice(0, -1) || file.startsWith(p));
    const isRootConfig = rootConfigRe.test(file);
    const isAuth = authPathRe.test(file);

    if (isExactFull || isPrefixFull || isRootConfig || isAuth) {
      fullReasons.push(file);
    }

    if (slicePrefix && file.startsWith(slicePrefix)) {
      const seg = file.slice(slicePrefix.length).split("/")[0];
      if (seg && !seg.startsWith(".") && !seg.startsWith("_")) {
        const sliceAbs = path.join(ROOT, slicePrefix, seg);
        if (fs.existsSync(sliceAbs) && fs.statSync(sliceAbs).isDirectory()) {
          sliceSet.add(seg);
        }
      }
    }
  }

  return { fullReasons, slices: [...sliceSet].sort() };
}

function executeCommand(name, cmd) {
  if (dryRun) {
    console.log(`[DRY-RUN] [${name}] ${cmd}`);
    return;
  }
  console.log(`\n[RUN] [${name}] ${cmd}`);
  const started = Date.now();
  const res = spawnSync(cmd, {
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
      `失敗したコマンドを個別確認してください: ${cmd}`
    );
  }
  console.log(`[PASS] [${name}] (${sec}s)`);
}

if (changedMode && explicitSlice !== null) {
  fail(
    "--changed とスライス名指定は同時に使用できません",
    "`node scripts/verify-task.mjs --changed` または `node scripts/verify-task.mjs <slice>` のどちらかを選んでください"
  );
}

if (explicitSlice !== null) {
  validateSliceName(explicitSlice);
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

let targetSlices = [];
if (changedMode) {
  const changedFiles = collectChangedFiles();
  const { fullReasons, slices } = classifyChanges(changedFiles, config);

  if (fullReasons.length > 0) {
    console.log("[verify:task] --changed: 全体検証対象の変更を検知したため verify:full へ昇格します:");
    for (const f of fullReasons) {
      console.log(`  - ${f}`);
    }
    const localFull = path.join(ROOT, "scripts/verify-full.mjs");
    const fullScript = fs.existsSync(localFull) ? localFull : path.join(SCRIPT_DIR, "verify-full.mjs");
    const fullArgs = [fullScript, `--root=${ROOT}`, ...(dryRun ? ["--dry-run"] : [])];
    const res = spawnSync(process.execPath, fullArgs, {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, HARNESS_ROOT: ROOT },
    });
    process.exit(res.status ?? 1);
  }

  targetSlices = slices;
  if (targetSlices.length > 0) {
    console.log(`[verify:task] --changed: 変更スライスを検出 (${targetSlices.join(", ")})`);
  } else {
    console.log("[verify:task] --changed: スライス変更なし（デフォルト検証を実行します）");
  }
} else if (explicitSlice !== null) {
  if (isConfigured(config.boundary?.sliceDir)) {
    const sliceRoot = path.join(ROOT, normalizeRelPath(config.boundary.sliceDir));
    const targetDir = path.join(sliceRoot, explicitSlice);
    if (fs.existsSync(sliceRoot) && (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory())) {
      fail(
        `スライス '${explicitSlice}' が ${config.boundary.sliceDir} 配下にディレクトリとして見つかりません`,
        `${config.boundary.sliceDir} 配下に存在するスライスディレクトリ名を指定してください`
      );
    }
  }
  targetSlices = [explicitSlice];
}

const steps = config.verify?.task;
if (!Array.isArray(steps) || steps.length === 0) {
  fail(
    "harness.config.json の verify.task が未設定です",
    "harness.config.json の verify.task に直列実行する検証ステップを配列で設定してください"
  );
}
const e2eExemptSlices = new Set(Array.isArray(config.sdd?.e2eExemptSlices) ? config.sdd.e2eExemptSlices : []);

const startedAll = Date.now();
console.log(
  `[verify:task] Start${targetSlices.length > 0 ? ` (slice: ${targetSlices.join(", ")})` : " (all/default)"}${dryRun ? " [dry-run]" : ""}`
);

for (let i = 0; i < steps.length; i++) {
  const step = typeof steps[i] === "string" ? { name: `step-${i + 1}`, cmd: steps[i] } : steps[i];
  const name = step?.name || `step-${i + 1}`;
  const hasTargets = targetSlices.length > 0;
  const skipIfE2eExempt = step?.skipIfE2eExempt === true;
  const hasNoSliceOverride = Boolean(step && typeof step === "object" && Object.hasOwn(step, "cmdWhenNoSlice"));
  const rawCmd = hasTargets ? step?.cmd : (hasNoSliceOverride ? step.cmdWhenNoSlice : step?.cmd);

  if (rawCmd === null || rawCmd === undefined || String(rawCmd).trim() === "" || String(rawCmd).trim() === "該当なし") {
    console.log(`[SKIP] ${name}`);
    continue;
  }

  const cmdText = String(rawCmd).trim();
  if (PLACEHOLDER_RE.test(cmdText)) {
    fail(
      `ステップ '${name}' に未置換のプレースホルダが残っています: ${cmdText}`,
      "harness.config.json の verify.task を実コマンドへ置換してください（不要なステップは null）"
    );
  }

  if (cmdText.includes("{slice}")) {
    if (!hasTargets) {
      fail(
        `ステップ '${name}' はスライス指定が必要です: ${cmdText}`,
        "node scripts/verify-task.mjs <slice>（または --changed）を指定するか、harness.config.json に cmdWhenNoSlice を設定してください"
      );
    }
    for (const slice of targetSlices) {
      const label = targetSlices.length > 1 ? `${name}:${slice}` : name;
      if (skipIfE2eExempt && e2eExemptSlices.has(slice)) {
        console.log(`[SKIP] ${label} (sdd.e2eExemptSlices)`);
        continue;
      }
      executeCommand(label, cmdText.replaceAll("{slice}", slice));
    }
  } else {
    if (skipIfE2eExempt && hasTargets && targetSlices.every((slice) => e2eExemptSlices.has(slice))) {
      console.log(`[SKIP] ${name} (sdd.e2eExemptSlices)`);
      continue;
    }
    executeCommand(name, cmdText);
  }
}

const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1);
console.log(`\n[verify:task] All steps passed (${totalSec}s).`);
