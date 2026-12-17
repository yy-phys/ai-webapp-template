import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const rootArg = args.find((a) => a.startsWith("--root="));
const baseArg = args.find((a) => a.startsWith("--base="));
const dryRun = args.includes("--dry-run");
const githubSummary = args.includes("--github-summary");
const reviewSurfaceOnly = args.includes("--review-surface") || githubSummary;
const changedMode = args.includes("--changed") || reviewSurfaceOnly;
const positional = args.filter((a) => !a.startsWith("--"));
const explicitSlice = positional[0] ?? null;
const baseRef = baseArg ? baseArg.slice("--base=".length) : null;

const ROOT = path.resolve(
  rootArg ? rootArg.slice("--root=".length) : process.env.HARNESS_ROOT || path.resolve(SCRIPT_DIR, "..")
);
const CONFIG_PATH = path.join(ROOT, "harness.config.json");
const PLACEHOLDER_RE = /\{\{[A-Z0-9_]+\}\}/;

const toRelPosix = (p) => p.split(path.sep).join("/").replace(/^\.\//, "");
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
    .map((line) => toRelPosix(line.trim()))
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
  const modifiedTracked = new Set();
  const addAll = (target, list) => {
    if (!list) return;
    for (const f of list) target.add(f);
  };

  if (baseRef) {
    const baseDiff = runGitLines(["diff", "--name-only", `${baseRef}...HEAD`]);
    if (baseDiff === null) {
      fail(`ベース参照 '${baseRef}' の差分を取得できませんでした`, "有効なブランチ名またはコミット参照を --base=<ref> に指定してください");
    }
    addAll(files, baseDiff);
    addAll(modifiedTracked, runGitLines(["diff", "--diff-filter=MDR", "--name-only", `${baseRef}...HEAD`]));
  }

  addAll(files, runGitLines(["diff", "--name-only"]));
  addAll(files, runGitLines(["diff", "--cached", "--name-only"]));
  addAll(files, runGitLines(["ls-files", "--others", "--exclude-standard"]));
  addAll(modifiedTracked, runGitLines(["diff", "--diff-filter=MDR", "--name-only"]));
  addAll(modifiedTracked, runGitLines(["diff", "--cached", "--diff-filter=MDR", "--name-only"]));

  if (files.size === 0 && !baseRef) {
    const hasPrev = runGitLines(["rev-parse", "--verify", "HEAD~1"]);
    if (hasPrev) {
      addAll(files, runGitLines(["diff", "--name-only", "HEAD~1..HEAD"]));
      addAll(modifiedTracked, runGitLines(["diff", "--diff-filter=MDR", "--name-only", "HEAD~1..HEAD"]));
    }
  }

  return { changedFiles: [...files].sort(), modifiedTracked };
}

// Language-agnostic path matchers only; stack-specific manifests/configs/ORM migrations belong in verify.fullTriggerPaths.
const SQL_OR_MIGRATION_RE = /(?:^|\/)migrations?\/|\.sql$/i;
const AUTH_PATH_RE = /(^|[\/._-])(?:auth|authentication|authorization)([\/._-]|$)/i;

function getConfiguredTriggerPaths(config) {
  const out = [];
  if (Array.isArray(config.verify?.fullTriggerPaths)) {
    for (const p of config.verify.fullTriggerPaths) {
      if (isConfigured(p)) {
        const norm = normalizeRelPath(p);
        if (norm) out.push(norm);
      }
    }
  }
  return out;
}

const matchesPathPrefix = (file, normPath) => file === normPath || file.startsWith(`${normPath}/`);

function getSliceRoots(config) {
  const roots = [];
  for (const dir of [config.boundary?.sliceDir, config.sdd?.unitTestDir, config.sdd?.e2eTestDir]) {
    if (isConfigured(dir)) {
      const norm = normalizeRelPath(dir);
      if (norm && !roots.includes(norm)) roots.push(norm);
    }
  }
  return roots;
}

function classifyChanges(changedFiles, config) {
  const b = config.boundary ?? {};
  const sliceNorm = isConfigured(b.sliceDir) ? normalizeRelPath(b.sliceDir) : null;
  const slicePrefix = sliceNorm ? `${sliceNorm}/` : null;
  const sliceRootPrefixes = getSliceRoots(config).map((d) => `${d}/`);
  const fullTriggerDirs = [
    b.sharedDir,
    b.sharedUiDir,
    b.sharedDomainDir,
    b.appDir,
    "scripts/project-checks",
    ".ai-rules",
    ...getConfiguredTriggerPaths(config),
  ]
    .filter(isConfigured)
    .map(normalizeRelPath)
    .filter(Boolean);

  const productSpec = isConfigured(config.sdd?.productSpecPath)
    ? normalizeRelPath(config.sdd.productSpecPath)
    : "docs/PRODUCT_SPEC.md";
  const fullTriggerExact = new Set([
    "harness.config.json",
    "AGENTS.md",
    "DESIGN.md",
    productSpec,
    ".github/workflows/ci.yml",
    ".mwgrc",
  ]);

  const fullReasons = [];
  const sliceSet = new Set();

  for (const file of changedFiles) {
    const isExactFull = fullTriggerExact.has(file);
    const isPrefixFull = fullTriggerDirs.some((p) => matchesPathPrefix(file, p));
    const isAuth = AUTH_PATH_RE.test(file);
    const isSqlOrMigration = SQL_OR_MIGRATION_RE.test(file);

    if (isExactFull || isPrefixFull || isAuth || isSqlOrMigration) {
      fullReasons.push(file);
    }

    if (slicePrefix) {
      for (const prefix of sliceRootPrefixes) {
        if (!file.startsWith(prefix)) continue;
        const seg = file.slice(prefix.length).split("/")[0];
        if (seg && !seg.startsWith(".") && !seg.startsWith("_")) {
          const sliceAbs = path.join(ROOT, slicePrefix, seg);
          if (fs.existsSync(sliceAbs) && fs.statSync(sliceAbs).isDirectory()) {
            sliceSet.add(seg);
          }
        }
        break;
      }
    }
  }

  return { fullReasons, slices: [...sliceSet].sort() };
}

function printReviewSurface(changedFiles, modifiedTracked, config) {
  if (changedFiles.length === 0) {
    console.log("[verify:task] Review Surface: 変更ファイルなし");
    return;
  }
  const changedSet = new Set(changedFiles);
  const b = config.boundary ?? {};
  const sdd = config.sdd ?? {};
  const specName = sdd.specFileName ?? "SPEC.md";
  const unitRe = new RegExp(sdd.unitTestRegex ?? "\\.(test|spec)\\.(ts|tsx|js|jsx)$");
  const e2eRe = new RegExp(sdd.e2eTestRegex ?? "\\.e2e\\.(ts|tsx|js|jsx)$");
  const productSpec = isConfigured(sdd.productSpecPath) ? normalizeRelPath(sdd.productSpecPath) : "docs/PRODUCT_SPEC.md";
  const sliceNorm = isConfigured(b.sliceDir) ? normalizeRelPath(b.sliceDir) : null;
  const slicePrefix = sliceNorm ? `${sliceNorm}/` : null;
  const rawApis = Array.isArray(b.publicApiFiles) ? b.publicApiFiles.filter(isConfigured) : [];
  const apiExact = new Set(rawApis.map((f) => f.replace(/^\/+|\/+$/g, "")));
  const configuredTriggers = getConfiguredTriggerPaths(config);
  const configExact = new Set(["harness.config.json", "AGENTS.md", ".mwgrc"]);

  const specs = [];
  const contractsAndData = [];
  const securityAndConfig = [];
  const specLessTestEdits = [];
  let internalCount = 0;

  for (const file of changedFiles) {
    const base = path.posix.basename(file);
    const isSpec =
      file === productSpec ||
      file === "DESIGN.md" ||
      file.endsWith(`/${specName}`) ||
      file === specName ||
      file.startsWith("docs/decisions/");
    const isSlicePublicApi =
      Boolean(slicePrefix && file.startsWith(slicePrefix) && apiExact.size > 0) &&
      (() => {
        const rest = file.slice(slicePrefix.length).split("/");
        return rest.length === 2 && apiExact.has(rest[1]);
      })();
    const isContractOrSchema = isSlicePublicApi || SQL_OR_MIGRATION_RE.test(file);
    const isSecOrCfg =
      AUTH_PATH_RE.test(file) ||
      configExact.has(file) ||
      configuredTriggers.some((p) => matchesPathPrefix(file, p)) ||
      file.startsWith(".ai-rules/") ||
      file.startsWith(".github/") ||
      file.startsWith("scripts/");
    const sliceRootPrefixes = getSliceRoots(config).map((d) => `${d}/`);
    const isExistingTestEdit =
      modifiedTracked.has(file) &&
      (unitRe.test(base) || e2eRe.test(base)) &&
      (() => {
        if (changedSet.has(productSpec)) return false;
        if (slicePrefix) {
          for (const prefix of sliceRootPrefixes) {
            if (!file.startsWith(prefix)) continue;
            const seg = file.slice(prefix.length).split("/")[0];
            if (seg && changedSet.has(`${slicePrefix}${seg}/${specName}`)) return false;
            break;
          }
        }
        return true;
      })();

    if (isSpec) specs.push(file);
    else if (isContractOrSchema) contractsAndData.push(file);
    else if (isSecOrCfg) securityAndConfig.push(file);
    else if (isExistingTestEdit) specLessTestEdits.push(file);
    else internalCount++;
  }

  const fmt = (items) => (items.length > 0 ? items.join(", ") : "なし");
  console.log("[verify:task] Review Surface (人間レビュー優先面 / 機械検証面):");
  console.log(`  - 仕様・Why (${specs.length}): ${fmt(specs)}`);
  console.log(`  - 公開契約・DB変更 (${contractsAndData.length}): ${fmt(contractsAndData)}`);
  console.log(`  - 認可・設定・ガード (${securityAndConfig.length}): ${fmt(securityAndConfig)}`);
  console.log(
    `  - 仕様未変更の既存テスト変更 (${specLessTestEdits.length}): ${
      specLessTestEdits.length > 0 ? `[要確認] ${specLessTestEdits.join(", ")}` : "なし"
    }`
  );
  console.log(`  - スライス内部実装・新規/同期テスト: ${internalCount} ファイル（ハーネス＋自動テストで検証）`);

  if (githubSummary) {
    for (const file of specLessTestEdits) {
      console.log(
        `::warning file=${file}::Existing test modified or deleted without corresponding ${specName} change. Verify assertions were not weakened.`
      );
    }
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      const nonCodeRe = /\.(?:md|txt|json|ya?ml|toml|lock)$/i;
      const codeOrSqlTargets = changedFiles.filter((f) => !nonCodeRe.test(f) && !f.startsWith("docs/"));
      const allowLineRe = /^\+(?!\+\+).*(?:\/\/|--|#)\s*harness-allow:/;
      let allowAdds = 0;
      if (codeOrSqlTargets.length > 0) {
        const diffCmds = baseRef
          ? [["diff", "-U0", `${baseRef}...HEAD`, "--", ...codeOrSqlTargets]]
          : [
              ["diff", "-U0", "--", ...codeOrSqlTargets],
              ["diff", "--cached", "-U0", "--", ...codeOrSqlTargets],
            ];
        for (const diffArgs of diffCmds) {
          const diffRes = spawnSync("git", ["-c", "core.quotepath=false", ...diffArgs], {
            cwd: ROOT,
            encoding: "utf8",
          });
          if (diffRes.status === 0) {
            allowAdds += diffRes.stdout.split(/\r?\n/).filter((l) => allowLineRe.test(l)).length;
          }
        }
      }
      const mdList = (items, emptyLabel = "_No changes_") =>
        items.length > 0 ? items.map((f) => `- \`${f}\``).join("\n") : emptyLabel;
      const md = [
        "### Human Review Surface (AI-Driven PR Triage)",
        "",
        "#### 1. Specs & Decisions (Why / Acceptance Criteria)",
        mdList(specs),
        "",
        "#### 2. Public Contracts & DB Schema / Migrations",
        mdList(contractsAndData),
        "",
        `#### 3. Auth, Guards & Configuration (New \`harness-allow\` lines: ${allowAdds})`,
        mdList(securityAndConfig),
        "",
        "#### 4. Existing Tests Modified/Deleted Without Spec Change (Oracle Drift Check)",
        mdList(specLessTestEdits, "_None_"),
        "",
        "#### 5. Machine-Verified Slice Internals & New/Synced Tests",
        `- **${internalCount}** file(s) covered by \`check:harness\` + \`verify:full\``,
        "",
      ].join("\n");
      fs.appendFileSync(summaryPath, md, "utf8");
    }
  }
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
  const { changedFiles, modifiedTracked } = collectChangedFiles();
  printReviewSurface(changedFiles, modifiedTracked, config);
  if (reviewSurfaceOnly) {
    process.exit(0);
  }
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
    console.log(`[verify:task] --changed: 変更スライスを検出 (${slices.join(", ")})`);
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
