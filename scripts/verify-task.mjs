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

  // Working tree changes (unstaged, staged, untracked)
  addAll(files, runGitLines(["diff", "--name-only"]));
  addAll(files, runGitLines(["diff", "--cached", "--name-only"]));
  addAll(files, runGitLines(["ls-files", "--others", "--exclude-standard"]));
  addAll(modifiedTracked, runGitLines(["diff", "--diff-filter=MDR", "--name-only"]));
  addAll(modifiedTracked, runGitLines(["diff", "--cached", "--diff-filter=MDR", "--name-only"]));

  // If working tree is clean and no --base was given, fall back to latest commit diff
  if (files.size === 0 && !baseRef) {
    const hasPrev = runGitLines(["rev-parse", "--verify", "HEAD~1"]);
    if (hasPrev) {
      addAll(files, runGitLines(["diff", "--name-only", "HEAD~1..HEAD"]));
      addAll(modifiedTracked, runGitLines(["diff", "--diff-filter=MDR", "--name-only", "HEAD~1..HEAD"]));
    }
  }

  return { changedFiles: [...files].sort(), modifiedTracked };
}

const SCHEMA_OR_MIGRATION_RE = /(?:^|\/)(?:migrations?|prisma|drizzle)\/|\.(?:sql|prisma)$/i;

function collectSourceFiles(dir, extRe) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectSourceFiles(full, extRe));
    else if (extRe.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * 変更されたスライスを import している呼び出し元スライスを逆引き（推移閉包）して検証対象へ追加する。
 * @param {string[]} directSlices @param {any} config
 */
function expandDependentSlices(directSlices, config) {
  if (directSlices.length === 0 || !isConfigured(config.boundary?.sliceDir)) {
    return { allSlices: directSlices, propagated: [] };
  }
  const sliceNorm = normalizeRelPath(config.boundary.sliceDir);
  const slicePrefix = `${sliceNorm}/`;
  const sliceRootAbs = path.join(ROOT, sliceNorm);
  if (!fs.existsSync(sliceRootAbs)) {
    return { allSlices: directSlices, propagated: [] };
  }

  const exts = config.sourceExtensions ?? [".ts", ".tsx", ".js", ".jsx"];
  const extRe = new RegExp(`(${exts.map((e) => e.replace(".", "\\.")).join("|")})$`);
  const stripExt = (p) => p.replace(extRe, "").replace(/\/$/, "");

  /** @type {Array<[string, string]>} */
  const aliasEntries = [];
  if (config.aliases && typeof config.aliases === "object" && !Array.isArray(config.aliases)) {
    for (const [prefix, targetDir] of Object.entries(config.aliases)) {
      if (isConfigured(prefix) && isConfigured(targetDir)) {
        aliasEntries.push([prefix, normalizeRelPath(targetDir)]);
      }
    }
  }
  if (isConfigured(config.aliasPrefix) && isConfigured(config.srcDir) && !aliasEntries.some(([p]) => p === config.aliasPrefix)) {
    aliasEntries.push([config.aliasPrefix, normalizeRelPath(config.srcDir)]);
  }
  aliasEntries.sort((a, b) => b[0].length - a[0].length);

  const resolveLocal = (fromAbs, specifier) => {
    for (const [prefix, baseDir] of aliasEntries) {
      if (prefix.endsWith("/")) {
        if (specifier.startsWith(prefix)) {
          const rest = specifier.slice(prefix.length).replace(/^\/+/, "");
          return stripExt(path.posix.normalize(baseDir ? (rest ? `${baseDir}/${rest}` : baseDir) : rest));
        }
      } else if (specifier === prefix || specifier.startsWith(`${prefix}/`)) {
        const rest = specifier === prefix ? "" : specifier.slice(prefix.length + 1).replace(/^\/+/, "");
        return stripExt(path.posix.normalize(baseDir ? (rest ? `${baseDir}/${rest}` : baseDir) : rest));
      }
    }
    if (specifier.startsWith(".")) {
      return stripExt(toPosix(path.relative(ROOT, path.resolve(path.dirname(fromAbs), specifier))));
    }
    return null;
  };

  const importRe =
    /\bimport\s+["']([^"']+)["']|\b(?:import|export)\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\*\s+as\s+[\w$]+|\{[^}]*\}))?)\s+from\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;

  /** @type {Map<string, Set<string>>} */
  const reverseDeps = new Map();
  for (const entry of fs.readdirSync(sliceRootAbs, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name.startsWith("_")) continue;
    const fromSlice = entry.name;
    for (const fileAbs of collectSourceFiles(path.join(sliceRootAbs, fromSlice), extRe)) {
      const raw = fs.readFileSync(fileAbs, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      importRe.lastIndex = 0;
      let m;
      while ((m = importRe.exec(raw)) !== null) {
        const specifier = m[1] || m[2] || m[3];
        if (!specifier) continue;
        const target = resolveLocal(fileAbs, specifier);
        if (!target || !target.startsWith(slicePrefix)) continue;
        const toSlice = target.slice(slicePrefix.length).split("/")[0];
        if (!toSlice || toSlice === fromSlice) continue;
        let set = reverseDeps.get(toSlice);
        if (!set) {
          set = new Set();
          reverseDeps.set(toSlice, set);
        }
        set.add(fromSlice);
      }
    }
  }

  const visited = new Set(directSlices);
  const queue = [...directSlices];
  const propagated = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const importer of reverseDeps.get(cur) ?? []) {
      if (!visited.has(importer)) {
        visited.add(importer);
        propagated.push(importer);
        queue.push(importer);
      }
    }
  }
  return { allSlices: [...visited].sort(), propagated: propagated.sort() };
}

function classifyChanges(changedFiles, config) {
  const b = config.boundary ?? {};
  const sliceNorm = isConfigured(b.sliceDir) ? normalizeRelPath(b.sliceDir) : null;
  const slicePrefix = sliceNorm ? `${sliceNorm}/` : null;
  const fullTriggerPrefixes = [
    b.sharedDir,
    b.sharedUiDir,
    b.sharedDomainDir,
    b.appDir,
    "scripts/project-checks",
    ".ai-rules",
  ]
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

  const productSpec = isConfigured(config.sdd?.productSpecPath)
    ? normalizeRelPath(config.sdd.productSpecPath)
    : "docs/PRODUCT_SPEC.md";
  const manifestFile = config.deps?.manifest === null ? null : (config.deps?.manifest ?? "package.json");
  const fullTriggerExact = new Set([
    "harness.config.json",
    "AGENTS.md",
    productSpec,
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
    const isSchemaOrMigration = SCHEMA_OR_MIGRATION_RE.test(file);

    if (isExactFull || isPrefixFull || isRootConfig || isAuth || isSchemaOrMigration) {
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

function printReviewSurface(changedFiles, modifiedTracked, config) {
  if (changedFiles.length === 0) {
    console.log("[verify:task] Review Surface: 変更ファイルなし");
    return;
  }
  const changedSet = new Set(changedFiles);
  const b = config.boundary ?? {};
  const sdd = config.sdd ?? {};
  const exts = config.sourceExtensions ?? [".ts", ".tsx", ".js", ".jsx"];
  const extRe = new RegExp(`(${exts.map((e) => e.replace(".", "\\.")).join("|")})$`);
  const specName = sdd.specFileName ?? "SPEC.md";
  const unitRe = new RegExp(sdd.unitTestRegex ?? "\\.(test|spec)\\.(ts|tsx|js|jsx)$");
  const e2eRe = new RegExp(sdd.e2eTestRegex ?? "\\.e2e\\.(ts|tsx|js|jsx)$");
  const productSpec = isConfigured(sdd.productSpecPath) ? normalizeRelPath(sdd.productSpecPath) : "docs/PRODUCT_SPEC.md";
  const sliceNorm = isConfigured(b.sliceDir) ? normalizeRelPath(b.sliceDir) : null;
  const slicePrefix = sliceNorm ? `${sliceNorm}/` : null;
  const rawApis = Array.isArray(b.publicApiFiles)
    ? b.publicApiFiles.filter(isConfigured)
    : isConfigured(b.publicApiFile)
      ? [b.publicApiFile]
      : ["index.ts"];
  const apiBases = new Set(rawApis.map((f) => f.replace(extRe, "").replace(/^\/+|\/+$/g, "")));
  const authPathRe = /(^|[\/._-])(?:auth|authentication|authorization)([\/._-]|$)/i;
  const rootConfigRe =
    /^(?:tsconfig(?:\.[^/]+)?\.json|(?:eslint|prettier|vitest|jest|playwright|vite|next|nuxt|svelte|astro|remix|tailwind|postcss|drizzle|prisma)\.config\.[^/]+|biome\.jsonc?|\.eslintrc(?:\.[^/]+)?)$/;
  const configExact = new Set([
    "harness.config.json",
    "AGENTS.md",
    ".mwgrc",
    "package.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
  ]);

  const specs = [];
  const contractsAndData = [];
  const securityAndConfig = [];
  const specLessTestEdits = [];
  let internalCount = 0;

  for (const file of changedFiles) {
    const base = path.posix.basename(file);
    const isSpec =
      file === productSpec ||
      file.endsWith(`/${specName}`) ||
      file === specName ||
      file.startsWith("docs/decisions/");
    const isSlicePublicApi =
      Boolean(slicePrefix && file.startsWith(slicePrefix)) &&
      (() => {
        const rest = file.slice(slicePrefix.length).split("/");
        return rest.length === 2 && apiBases.has(rest[1].replace(extRe, ""));
      })();
    const isContractOrSchema = isSlicePublicApi || SCHEMA_OR_MIGRATION_RE.test(file);
    const isSecOrCfg =
      authPathRe.test(file) ||
      configExact.has(file) ||
      rootConfigRe.test(file) ||
      file.startsWith(".ai-rules/") ||
      file.startsWith(".github/") ||
      file.startsWith("scripts/");
    const isExistingTestEdit =
      modifiedTracked.has(file) &&
      (unitRe.test(base) || e2eRe.test(base)) &&
      (() => {
        if (changedSet.has(productSpec)) return false;
        if (slicePrefix && file.startsWith(slicePrefix)) {
          const seg = file.slice(slicePrefix.length).split("/")[0];
          if (seg && changedSet.has(`${slicePrefix}${seg}/${specName}`)) return false;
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
      const diffRangeArgs = baseRef ? ["diff", "-U0", `${baseRef}...HEAD`] : ["diff", "-U0"];
      const diffRes = spawnSync("git", ["-c", "core.quotepath=false", ...diffRangeArgs, "--", ":(exclude).github/workflows/ci.yml"], {
        cwd: ROOT,
        encoding: "utf8",
      });
      const allowAdds =
        diffRes.status === 0
          ? diffRes.stdout.split(/\r?\n/).filter((l) => /^\+[^+].*harness-allow:/.test(l)).length
          : 0;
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

  const { allSlices, propagated } = expandDependentSlices(slices, config);
  targetSlices = allSlices;
  if (targetSlices.length > 0) {
    const propNote = propagated.length > 0 ? ` / 依存元波及: ${propagated.join(", ")}` : "";
    console.log(`[verify:task] --changed: 変更スライスを検出 (${slices.join(", ")}${propNote})`);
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
