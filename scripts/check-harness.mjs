import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const rootArg = args.find((a) => a.startsWith("--root="));
const ROOT = path.resolve(
  rootArg ? rootArg.slice("--root=".length) : process.env.HARNESS_ROOT || path.resolve(SCRIPT_DIR, "..")
);
const CONFIG_PATH = path.join(ROOT, "harness.config.json");

const runAll = args.includes("--all");
const onlyArg = args.find((a) => a.startsWith("--only="));
const selectedStages = onlyArg
  ? onlyArg
      .slice("--only=".length)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : null;

const VALID_STAGES = ["rules", "sdd", "trace", "e2e-hygiene", "migration-safety", "custom"];

if (selectedStages) {
  const unknown = selectedStages.filter((s) => !VALID_STAGES.includes(s));
  if (unknown.length > 0) {
    console.error(`[check-harness] Unknown stage(s): ${unknown.join(", ")}`);
    console.error(`[FIX] Valid stages: ${VALID_STAGES.join(", ")}`);
    process.exit(1);
  }
}

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "target",
  "dist",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".astro",
  "build",
  "out",
  "coverage",
  "test-results",
  "playwright-report",
  "__pycache__",
  ".venv",
  "venv",
]);

/** @param {string} p */
const toPosix = (p) => p.split(path.sep).join("/");

/** @param {string} p */
const normalizeRelPath = (p) => p.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");

/** @param {unknown} rel */
const isConfigured = (rel) =>
  typeof rel === "string" && rel.trim().length > 0 && rel.trim() !== "該当なし" && !/\{\{[A-Z0-9_]+\}\}/.test(rel);

const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isStringOrNull = (v) => v === null || typeof v === "string";
const isStringArray = (v) => Array.isArray(v) && v.every((item) => typeof item === "string");

/** @param {string} dir @param {RegExp} fileRegex */
function collectFiles(dir, fileRegex) {
  if (!fs.existsSync(dir)) return [];
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, fileRegex));
    } else if (fileRegex.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** @param {string} name */
const isListableDirName = (name) => !name.startsWith(".") && !name.startsWith("_") && !IGNORED_DIRS.has(name);

/** @param {string} absDir */
function listSubdirs(absDir) {
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) return [];
  return fs
    .readdirSync(absDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && isListableDirName(e.name))
    .map((e) => e.name)
    .sort();
}

/** @param {string} raw */
const countLines = (raw) => {
  const content = raw.replace(/\r\n/g, "\n").trim();
  return content ? content.split("\n").length : 0;
};

/** @param {string} text @param {number} index */
function lineIndexAt(text, index) {
  let line = 0;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Strip C-style (//, /* *\/) comments while preserving line numbers and skipping
 * string/template/regex literals (used for JS/TS E2E files and C-like test files).
 * @param {string} source
 */
function stripCLikeCommentsPreserveLines(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  const len = normalized.length;
  /** @type {string[]} */
  const out = [];
  let i = 0;

  while (i < len) {
    const ch = normalized[i];
    const next = i + 1 < len ? normalized[i + 1] : "";

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && normalized[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      out.push("  ");
      i += 2;
      while (i < len) {
        if (normalized[i] === "*" && i + 1 < len && normalized[i + 1] === "/") {
          out.push("  ");
          i += 2;
          break;
        }
        out.push(normalized[i] === "\n" ? "\n" : " ");
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out.push(ch);
      i++;
      while (i < len) {
        const c = normalized[i];
        if (c === "\\") {
          out.push(c);
          if (i + 1 < len) {
            out.push(normalized[i + 1]);
            i += 2;
          } else {
            i++;
          }
          continue;
        }
        out.push(c);
        i++;
        if (c === quote || (quote !== "`" && c === "\n")) break;
      }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

/**
 * Strip `#` line comments (Python / Ruby) while preserving line numbers and skipping
 * quoted strings (including Python triple-quoted strings) so CSS selectors like `"form #submit"` stay intact.
 * @param {string} source
 */
function stripHashCommentsPreserveLines(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  const len = normalized.length;
  /** @type {string[]} */
  const out = [];
  let i = 0;

  while (i < len) {
    const ch = normalized[i];
    if (ch === "#") {
      while (i < len && normalized[i] !== "\n") i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const isTriple = normalized[i + 1] === ch && normalized[i + 2] === ch;
      if (isTriple) {
        out.push(ch, ch, ch);
        i += 3;
        while (i < len) {
          const c = normalized[i];
          if (c === "\\") {
            out.push(c);
            if (i + 1 < len) {
              out.push(normalized[i + 1]);
              i += 2;
            } else {
              i++;
            }
            continue;
          }
          if (c === ch && normalized[i + 1] === ch && normalized[i + 2] === ch) {
            out.push(ch, ch, ch);
            i += 3;
            break;
          }
          out.push(c);
          i++;
        }
        continue;
      }
      out.push(ch);
      i++;
      while (i < len) {
        const c = normalized[i];
        if (c === "\\") {
          out.push(c);
          if (i + 1 < len) {
            out.push(normalized[i + 1]);
            i += 2;
          } else {
            i++;
          }
          continue;
        }
        out.push(c);
        i++;
        if (c === ch || c === "\n") break;
      }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

/**
 * Check `<commentPrefix> harness-allow: <reason>` on any of the given 0-based line indices
 * or as a standalone comment on the immediately preceding line.
 * @param {string[]} rawLines
 * @param {number[]} lineIndices
 * @param {string} [commentPrefix]
 */
function checkAllowDirective(rawLines, lineIndices, commentPrefix = "\\/\\/") {
  const inlineRe = new RegExp(`(?:${commentPrefix})\\s*harness-allow(?::(.*))?$`);
  const precedingRe = new RegExp(`^\\s*(?:${commentPrefix})\\s*harness-allow(?::(.*))?$`);
  const inlineIndices = new Set(lineIndices);
  const precedingIndices = new Set();
  for (const idx of lineIndices) {
    if (idx > 0 && !inlineIndices.has(idx - 1)) {
      precedingIndices.add(idx - 1);
    }
  }
  let sawInvalid = false;
  for (const idx of inlineIndices) {
    const match = (rawLines[idx] ?? "").match(inlineRe);
    if (match) {
      const reason = (match[1] ?? "").trim();
      if (reason.length >= 5) return { allowed: true, invalidReason: false, reason };
      sawInvalid = true;
    }
  }
  for (const idx of precedingIndices) {
    const match = (rawLines[idx] ?? "").match(precedingRe);
    if (match) {
      const reason = (match[1] ?? "").trim();
      if (reason.length >= 5) return { allowed: true, invalidReason: false, reason };
      sawInvalid = true;
    }
  }
  return { allowed: false, invalidReason: sawInvalid, reason: "" };
}

/** @param {any} config */
function listSlices(config) {
  /** @type {Array<{ name: string, relDir: string, absDir: string }>} */
  const out = [];
  const sliceDirRel = config.boundary?.sliceDir;
  if (isConfigured(sliceDirRel)) {
    const rel = normalizeRelPath(sliceDirRel);
    for (const name of listSubdirs(path.join(ROOT, rel))) {
      out.push({ name, relDir: `${rel}/${name}`, absDir: path.join(ROOT, rel, name) });
    }
  }
  return out;
}

const CONFIG_SCHEMA = {
  topKeys: new Set(["_initRequired", "boundary", "sdd", "trace", "e2eHygiene", "migrationSafety", "customChecks", "verify"]),
  sections: {
    boundary: {
      sliceDir: ["string|null", isStringOrNull],
      publicApiFiles: ["string[]", isStringArray],
      sharedDir: ["string|null", isStringOrNull],
      sharedUiDir: ["string|null", isStringOrNull],
      sharedDomainDir: ["string|null", isStringOrNull],
      appDir: ["string|null", isStringOrNull],
    },
    sdd: {
      productSpecPath: ["string|null", isStringOrNull],
      specFileName: ["string", (v) => typeof v === "string"],
      maxSpecLines: ["number", (v) => typeof v === "number" && Number.isFinite(v) && v > 0],
      unitTestRegex: ["string", (v) => typeof v === "string"],
      e2eTestRegex: ["string", (v) => typeof v === "string"],
      requireUnitTest: ["boolean", (v) => typeof v === "boolean"],
      requireE2eTest: ["boolean", (v) => typeof v === "boolean"],
      e2eExemptSlices: ["string[]", isStringArray],
    },
    trace: {
      enabled: ["boolean", (v) => typeof v === "boolean"],
      acPattern: ["string", (v) => typeof v === "string"],
    },
    e2eHygiene: {
      dirs: ["string[]", isStringArray],
      fileRegex: ["string", (v) => typeof v === "string"],
    },
    migrationSafety: {
      enabled: ["boolean", (v) => typeof v === "boolean"],
      dirs: ["string[]", isStringArray],
    },
    verify: {
      fullTriggerPaths: ["string[]", isStringArray],
      task: ["array", (v) => Array.isArray(v)],
      full: ["array", (v) => Array.isArray(v)],
    },
  },
};

/** @param {unknown} config */
function validateConfig(config) {
  /** @type {Array<{ msg: string, fix: string }>} */
  const violations = [];
  if (!isPlainObject(config)) {
    return [
      {
        msg: "harness.config.json のルートは JSON オブジェクトである必要があります",
        fix: "harness.config.json をオブジェクト形式で記述してください",
      },
    ];
  }

  for (const key of Object.keys(config)) {
    if (!CONFIG_SCHEMA.topKeys.has(key)) {
      violations.push({
        msg: `harness.config.json に未知のキー '${key}' があります`,
        fix: `タイポを確認し、有効なキーのみ記述してください（有効なトップレベルキー: ${[...CONFIG_SCHEMA.topKeys].join(", ")}）`,
      });
    }
  }

  if ("_initRequired" in config && typeof config._initRequired !== "boolean") {
    violations.push({
      msg: "harness.config.json の '_initRequired' は boolean である必要があります",
      fix: "初期化完了時は '_initRequired' を削除してください",
    });
  }
  if ("customChecks" in config && !Array.isArray(config.customChecks)) {
    violations.push({
      msg: "harness.config.json の 'customChecks' は array である必要があります",
      fix: "harness.config.json の 'customChecks' を配列形式で設定してください",
    });
  }

  for (const [section, fieldSpec] of Object.entries(CONFIG_SCHEMA.sections)) {
    if (!(section in config) || config[section] === undefined) continue;
    const val = config[section];
    if (section === "trace" && typeof val === "boolean") continue;
    if (!isPlainObject(val)) {
      violations.push({
        msg: `harness.config.json の '${section}' はオブジェクトである必要があります`,
        fix: `harness.config.json の '${section}' をオブジェクト形式で記述してください`,
      });
      continue;
    }
    const allowedKeys = Object.keys(fieldSpec);
    for (const k of Object.keys(val)) {
      if (!(k in fieldSpec)) {
        violations.push({
          msg: `harness.config.json の '${section}' に未知のキー '${k}' があります`,
          fix: `タイポを確認してください（${section} の有効キー: ${allowedKeys.join(", ")}）`,
        });
        continue;
      }
      const [expected, check] = fieldSpec[k];
      if (!check(val[k])) {
        violations.push({
          msg: `harness.config.json の '${section}.${k}' は ${expected} である必要があります`,
          fix: `harness.config.json の '${section}.${k}' を ${expected} 形式で設定してください`,
        });
      }
    }
  }

  return violations;
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    return {
      ok: false,
      violations: [
        {
          msg: "harness.config.json が存在しません",
          fix: "テンプレートから harness.config.json を配置し、ブートストラップ手順で確定値を記入してください",
        },
      ],
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    const configViolations = validateConfig(parsed);
    if (configViolations.length > 0) {
      return { ok: false, violations: configViolations };
    }
    return { ok: true, config: parsed };
  } catch (err) {
    return {
      ok: false,
      violations: [
        {
          msg: `harness.config.json のJSON構文エラー: ${err instanceof Error ? err.message : String(err)}`,
          fix: "harness.config.json の構文を修正してください",
        },
      ],
    };
  }
}

// --- Stage 1: rules ---
function checkRules() {
  const localSyncScript = path.join(ROOT, "scripts/sync-ai-rules.mjs");
  const syncScript = fs.existsSync(localSyncScript) ? localSyncScript : path.join(SCRIPT_DIR, "sync-ai-rules.mjs");
  try {
    execFileSync(process.execPath, [syncScript, "--check"], {
      stdio: "pipe",
      encoding: "utf8",
      env: { ...process.env, HARNESS_ROOT: ROOT },
    });
    return { violations: [] };
  } catch (err) {
    const stderr = (err && typeof err === "object" && "stderr" in err ? String(err.stderr) : "").trim();
    return {
      violations: [
        {
          msg: stderr || "sync-ai-rules.mjs --check が失敗しました",
          fix: "未初期化マーカーやプレースホルダを解消し `node scripts/sync-ai-rules.mjs` を実行してください",
        },
      ],
    };
  }
}

// --- Stage 2: sdd ---
function checkSdd(config) {
  const sliceDirRel = config.boundary?.sliceDir;
  if (!isConfigured(sliceDirRel)) {
    return { violations: [], skipped: "boundary.sliceDir 未設定のためスキップ" };
  }
  const sliceAbs = path.join(ROOT, sliceDirRel);
  if (!fs.existsSync(sliceAbs)) {
    return { violations: [], skipped: `${sliceDirRel} 未作成のためスキップ` };
  }

  const sdd = config.sdd ?? {};
  const specName = sdd.specFileName ?? "SPEC.md";
  const maxLines = sdd.maxSpecLines ?? 50;
  const unitRe = new RegExp(sdd.unitTestRegex ?? "\\.(test|spec)\\.(ts|tsx|js|jsx)$");
  const e2eRe = new RegExp(sdd.e2eTestRegex ?? "\\.e2e\\.(ts|tsx|js|jsx)$");
  const e2eExemptSlices = new Set(Array.isArray(sdd.e2eExemptSlices) ? sdd.e2eExemptSlices : []);
  const productSpecRel = sdd.productSpecPath ?? "docs/PRODUCT_SPEC.md";
  const checkProductSpec = isConfigured(productSpecRel);
  const productSpecPath = checkProductSpec ? path.join(ROOT, productSpecRel) : null;
  const productSpecExists = Boolean(productSpecPath && fs.existsSync(productSpecPath));
  const productSpecRaw = productSpecExists && productSpecPath ? fs.readFileSync(productSpecPath, "utf8") : "";
  const productSpecReady = productSpecRaw.trim().length > 0;

  const violations = [];

  if (checkProductSpec && !productSpecExists) {
    violations.push({
      msg: `${productSpecRel} が存在しません`,
      fix: `プロダクト全体仕様 (${productSpecRel}) を作成し、目的・主要データ不変条件・横断業務ルールを記載してください`,
    });
  } else if (checkProductSpec && !productSpecReady) {
    violations.push({
      msg: `${productSpecRel} が空です`,
      fix: `${productSpecRel} にプロダクト概要と横断的な業務ルール・不変条件を記載してください`,
    });
  }

  const sliceNames = listSubdirs(sliceAbs);
  if (sliceNames.length === 0 && violations.length === 0) {
    return { violations: [], skipped: `${sliceDirRel} 配下にスライス未作成のためスキップ` };
  }

  const normSliceDir = normalizeRelPath(sliceDirRel);
  for (const sliceName of sliceNames) {
    const dirAbs = path.join(sliceAbs, sliceName);
    const relDir = `${normSliceDir}/${sliceName}`;

    const specPath = path.join(dirAbs, specName);
    if (!fs.existsSync(specPath)) {
      violations.push({
        msg: `${relDir}/${specName} が存在しません`,
        fix: `docs/AI_DEV_PLAYBOOK.md の Feature SPEC Template で ${relDir}/${specName} を作成してください`,
      });
    } else {
      const lines = countLines(fs.readFileSync(specPath, "utf8"));
      if (lines > maxLines) {
        violations.push({
          msg: `${relDir}/${specName} が上限 ${maxLines} 行を超えています (${lines} 行)`,
          fix: `Living Spec を20〜30行程度へ簡潔に整理するか、責務過多ならスライス分割を検討してください`,
        });
      }
    }

    const allFiles = collectFiles(dirAbs, /.*/);
    const hasUnit = allFiles.some((f) => unitRe.test(path.basename(f)) && !e2eRe.test(path.basename(f)));
    const hasE2e = allFiles.some((f) => e2eRe.test(path.basename(f)));

    if (sdd.requireUnitTest !== false && !hasUnit) {
      violations.push({
        msg: `${relDir} に単体/結合テストがありません`,
        fix: `${relDir}/${specName} の受け入れ基準に基づき単体/結合テストを追加してください`,
      });
    }
    if (sdd.requireE2eTest !== false && !e2eExemptSlices.has(sliceName) && !hasE2e) {
      violations.push({
        msg: `${relDir} に実ブラウザE2Eテストがありません`,
        fix: `${relDir}/${specName} の主要導線・異常系を検証する E2E テストを追加してください（UIを持たない純粋ドメイン/API専用スライスのみ harness.config.json の sdd.e2eExemptSlices へ明示登録可）`,
      });
    }
  }

  return { violations };
}

// --- Stage 3: trace (language-agnostic bidirectional SPEC.md AC-* <-> slice test traceability) ---
function checkTrace(config) {
  const tr = config.trace;
  const enabled = tr === true || (tr && typeof tr === "object" && tr.enabled === true);
  if (!enabled) {
    return { violations: [], skipped: "trace 無効または未設定のためスキップ" };
  }

  const acSource =
    tr && typeof tr === "object" && typeof tr.acPattern === "string" && tr.acPattern.length > 0
      ? tr.acPattern
      : "AC-\\d{2,}";
  let acRe;
  try {
    acRe = new RegExp(`(?<![A-Za-z0-9_-])(?:${acSource})(?![A-Za-z0-9_-])`, "g");
  } catch (err) {
    return {
      violations: [
        {
          msg: `harness.config.json の trace.acPattern 正規表現が不正です: ${err instanceof Error ? err.message : String(err)}`,
          fix: "trace.acPattern の正規表現構文を修正してください",
        },
      ],
    };
  }

  const slices = listSlices(config);
  if (slices.length === 0) {
    return { violations: [], skipped: "検証対象のスライスが未作成のためスキップ" };
  }

  const sdd = config.sdd ?? {};
  const specName = sdd.specFileName ?? "SPEC.md";
  const unitRe = new RegExp(sdd.unitTestRegex ?? "\\.(test|spec)\\.(ts|tsx|js|jsx)$");
  const e2eRe = new RegExp(sdd.e2eTestRegex ?? "\\.e2e\\.(ts|tsx|js|jsx)$");
  const isTestFileName = (name) => unitRe.test(name) || e2eRe.test(name);
  // Multi-language active test markers: JS/TS, Rust (#[test]/#[tokio::test]), Go (func Test), Python/Ruby (def test_, test/it/specify "...")
  const activeTestRe =
    /\b(?:test|it)(?:\.(?:concurrent|sequential|each|for))?\s*\(|#\[(?:[a-zA-Z0-9_]+::)*test\b|\bfunc\s+Test[A-Z0-9_]\w*\s*\(|\b(?:async\s+)?def\s+test_\w*\b|\b(?:test|it|specify)\s+["']/;
  const skippedTestRe =
    /\b(?:test|it|describe)\.(?:skip|skipIf|todo|fixme)\s*\(|#\[ignore(?:\s*=|\s*\()?|@(?:pytest\.mark\.(?:skip(?:if)?|xfail)|unittest\.skip(?:If|Unless)?)\b|\bpytest\.skip\s*\(|\b(?:xit|xspecify|xdescribe|xcontext)\s*(?:\(|["'])|^\s*(?:skip|pending)(?:\s|\(|$)/;
  const testHeaderLineRe = /^\s*(?:(?:pub\s+)?(?:async\s+)?(?:fn|def)\s+|(?:test|it|specify)\s+["'])/;
  const attrOrDecoLineRe = /^\s*(?:#\[|@)/;

  const violations = [];

  for (const slice of slices) {
    const specRel = `${slice.relDir}/${specName}`;
    const specAbs = path.join(slice.absDir, specName);
    if (!fs.existsSync(specAbs)) continue;

    const specCleaned = fs.readFileSync(specAbs, "utf8").replace(/<!--[\s\S]*?-->/g, "");
    const specAcSet = new Set(specCleaned.match(acRe) ?? []);
    if (specAcSet.size === 0) {
      violations.push({
        msg: `${specRel} に受け入れ基準 ID（例: AC-01）が定義されていません`,
        fix: `${specRel} の各受け入れ基準に AC-01, AC-02 ... を付与し、対応するテストで参照してください`,
      });
    }

    /** @type {Set<string>} */
    const coveredAc = new Set();
    const sliceTests = collectFiles(slice.absDir, /.*/).filter((f) => isTestFileName(path.basename(f)));

    for (const testAbs of sliceTests) {
      const relFile = toPosix(path.relative(ROOT, testAbs));
      const raw = fs.readFileSync(testAbs, "utf8").replace(/\r\n/g, "\n");
      const rawLines = raw.split("\n");
      const isHashComment = testAbs.endsWith(".py") || testAbs.endsWith(".rb");
      const stripped = isHashComment ? stripHashCommentsPreserveLines(raw) : stripCLikeCommentsPreserveLines(raw);
      const strippedLines = stripped.split("\n");
      const hasActiveTest = activeTestRe.test(stripped);
      /** @type {Set<number>} */
      const skippedLines = new Set();

      for (let i = 0; i < strippedLines.length; i++) {
        if (!skippedTestRe.test(strippedLines[i])) continue;
        skippedLines.add(i);
        // Check adjacent comment / test-header lines (e.g. JS preceding comment, Rust #[ignore] / Python @pytest.mark.skip above fn/def, Ruby/Python in-body skip)
        const checkIdxs = new Set([i]);
        if (i > 0 && /^\s*(?:\/\/|#(?![\[])|\*)/.test(rawLines[i - 1])) checkIdxs.add(i - 1);
        if (i > 0 && testHeaderLineRe.test(strippedLines[i - 1])) {
          checkIdxs.add(i - 1);
          if (i > 1 && /^\s*(?:\/\/|#(?![\[])|\*)/.test(rawLines[i - 2])) checkIdxs.add(i - 2);
        }
        for (let look = 1; look <= 3 && i + look < rawLines.length; look++) {
          const nextLine = strippedLines[i + look];
          if (testHeaderLineRe.test(nextLine)) {
            checkIdxs.add(i + look);
            break;
          }
          if (!attrOrDecoLineRe.test(nextLine)) break;
        }
        for (const idx of checkIdxs) {
          skippedLines.add(idx);
          for (const id of (rawLines[idx] ?? "").match(acRe) ?? []) {
            violations.push({
              msg: `${relFile}:${idx + 1}: 仕様トレース対象テスト (${id}) はスキップ/無効化できません`,
              fix: `テストを有効化してください（仕様変更時は先に ${specRel} を合意のうえ更新）`,
            });
          }
        }
      }

      /** @type {Set<string>} */
      const seenOrphans = new Set();
      for (let i = 0; i < rawLines.length; i++) {
        if (skippedLines.has(i)) continue;
        for (const acId of rawLines[i].match(acRe) ?? []) {
          if (!specAcSet.has(acId)) {
            if (!seenOrphans.has(acId)) {
              seenOrphans.add(acId);
              violations.push({
                msg: `${relFile}:${i + 1}: ${specRel} に存在しない受け入れ基準 ID '${acId}' を参照しています`,
                fix: `${specRel} に '${acId}' を定義するか、廃止された受け入れ基準のテスト参照を整理してください`,
              });
            }
          } else if (hasActiveTest) {
            coveredAc.add(acId);
          }
        }
      }
    }

    for (const acId of specAcSet) {
      if (!coveredAc.has(acId)) {
        violations.push({
          msg: `${specRel} の受け入れ基準 '${acId}' を検証するテストがありません`,
          fix: `${slice.relDir} 内のテスト名（または直前コメント）に '${acId}' を明記した検証を追加してください`,
        });
      }
    }
  }

  return { violations };
}

// --- Stage 4: e2e-hygiene ---
function checkE2eHygiene(config) {
  const dirs = (config.e2eHygiene?.dirs ?? []).filter(isConfigured);
  const fileRe = new RegExp(config.e2eHygiene?.fileRegex ?? "\\.e2e\\.(ts|tsx|js|jsx)$");

  const files = [...new Set(dirs.flatMap((d) => collectFiles(path.join(ROOT, d), fileRe)))];
  if (files.length === 0) {
    return { violations: [], skipped: "E2Eテストファイル未作成のためスキップ" };
  }

  const jsPatterns = [
    {
      re: /\b(?:test|describe|it)\.only\s*\(/,
      allowable: false,
      msg: ".only() が残っています",
      fix: ".only() を削除し、全テストが実行される状態に戻してください",
    },
    {
      re: /\b(?:test|describe|it)\.(?:skip|skipIf|fixme)\s*\(/,
      allowable: true,
      msg: ".skip() / .skipIf() / .fixme() が含まれています",
      fix: "テストを修正して有効化してください（一時的な環境制約のみ `// harness-allow: <5文字以上の具体的な理由>` を明記）",
    },
    {
      re: /\bwaitForTimeout\s*\(|\bnew\s+Promise\s*\(\s*(?:\([^)]*\)|[a-zA-Z0-9_]+)\s*=>\s*setTimeout\b/,
      allowable: true,
      msg: "固定時間待機（waitForTimeout / sleep）が検出されました",
      fix: "アクセシビリティ基準のロケータ（getByRole等）と自動待機・状態アサーション（expect(...).toBeVisible()等）へ置き換えてください",
    },
  ];
  const pyPatterns = [
    {
      re: /@pytest\.mark\.only\b/,
      allowable: false,
      msg: "@pytest.mark.only が残っています",
      fix: "@pytest.mark.only を削除し、全テストが実行される状態に戻してください",
    },
    {
      re: /@(?:pytest\.mark\.(?:skip(?:if)?|xfail)|unittest\.skip(?:If|Unless)?)\b|\bpytest\.skip\s*\(/,
      allowable: true,
      msg: "スキップ指定（skip / skipif / xfail）が含まれています",
      fix: "テストを修正して有効化してください（一時的な環境制約のみ `# harness-allow: <5文字以上の具体的な理由>` を明記）",
    },
    {
      re: /\bwait_for_timeout\s*\(|\b(?:time|asyncio)\.sleep\s*\(/,
      allowable: true,
      msg: "固定時間待機（wait_for_timeout / sleep）が検出されました",
      fix: "アクセシビリティ基準のロケータ（get_by_role等）と自動待機・状態アサーション（expect(...).to_be_visible()等）へ置き換えてください",
    },
  ];
  const rbPatterns = [
    {
      re: /\b(?:fit|fdescribe|fcontext)\s+["']|,\s*focus:\s*true\b/,
      allowable: false,
      msg: "フォーカス実行指定（fit / focus: true）が残っています",
      fix: "フォーカス指定を削除し、全テストが実行される状態に戻してください",
    },
    {
      re: /\b(?:xit|xspecify|xdescribe|xcontext)\s+["']|^\s*(?:skip|pending)(?:\s|\(|$)/,
      allowable: true,
      msg: "スキップ指定（skip / pending / xit）が含まれています",
      fix: "テストを修正して有効化してください（一時的な環境制約のみ `# harness-allow: <5文字以上の具体的な理由>` を明記）",
    },
    {
      re: /\bwait_for_timeout\s*\(|\bsleep\s*\(|\bsleep\s+\d/,
      allowable: true,
      msg: "固定時間待機（wait_for_timeout / sleep）が検出されました",
      fix: "アクセシビリティ基準のロケータと自動待機・状態アサーションへ置き換えてください",
    },
  ];

  const violations = [];
  const allows = [];
  for (const fileAbs of files) {
    const relFile = toPosix(path.relative(ROOT, fileAbs));
    const isPy = fileAbs.endsWith(".py");
    const isRb = fileAbs.endsWith(".rb");
    const patterns = isPy ? pyPatterns : isRb ? rbPatterns : jsPatterns;
    const commentPrefix = isPy || isRb ? "#" : "\\/\\/";
    const allowHint = isPy || isRb ? "`# harness-allow: <5文字以上の具体的な理由>`" : "`// harness-allow: <5文字以上の具体的な理由>`";

    const raw = fs.readFileSync(fileAbs, "utf8").replace(/\r\n/g, "\n");
    const rawLines = raw.split("\n");
    const strippedLines = (isPy || isRb ? stripHashCommentsPreserveLines(raw) : stripCLikeCommentsPreserveLines(raw)).split("\n");

    for (let i = 0; i < strippedLines.length; i++) {
      const line = strippedLines[i];
      for (const rule of patterns) {
        if (!rule.re.test(line)) continue;
        if (!rule.allowable) {
          violations.push({ msg: `${relFile}:${i + 1}: ${rule.msg}`, fix: rule.fix });
          continue;
        }
        const directive = checkAllowDirective(rawLines, [i], commentPrefix);
        if (directive.invalidReason) {
          violations.push({
            msg: `${relFile}:${i + 1}: harness-allow の理由が不足しています`,
            fix: `${allowHint} を明記してください`,
          });
        } else if (directive.allowed) {
          allows.push({ stage: "e2e-hygiene", file: relFile, line: i + 1, reason: directive.reason });
        } else {
          violations.push({ msg: `${relFile}:${i + 1}: ${rule.msg}`, fix: rule.fix });
        }
      }
    }
  }

  return { violations, allows };
}

// --- Stage 5: migration-safety (Fail-Closed destructive SQL DDL guard) ---
function stripSqlCommentsAndStrings(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  const len = normalized.length;
  /** @type {string[]} */
  const out = [];
  let i = 0;
  while (i < len) {
    const ch = normalized[i];
    const next = i + 1 < len ? normalized[i + 1] : "";
    if (ch === "-" && next === "-") {
      out.push("  ");
      i += 2;
      while (i < len && normalized[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out.push("  ");
      i += 2;
      while (i < len) {
        if (normalized[i] === "*" && i + 1 < len && normalized[i + 1] === "/") {
          out.push("  ");
          i += 2;
          break;
        }
        out.push(normalized[i] === "\n" ? "\n" : " ");
        i++;
      }
      continue;
    }
    if (ch === "'") {
      out.push("'");
      i++;
      while (i < len) {
        const c = normalized[i];
        if (c === "'" && normalized[i + 1] === "'") {
          out.push("  ");
          i += 2;
          continue;
        }
        if (c === "\\" && i + 1 < len) {
          out.push(" ", normalized[i + 1] === "\n" ? "\n" : " ");
          i += 2;
          continue;
        }
        if (c === "'") {
          out.push("'");
          i++;
          break;
        }
        out.push(c === "\n" ? "\n" : " ");
        i++;
      }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

function checkMigrationSafety(config) {
  const ms = config.migrationSafety ?? {};
  if (ms.enabled === false) {
    return { violations: [], skipped: "migrationSafety 無効のためスキップ" };
  }
  const candidateDirs = Array.isArray(ms.dirs)
    ? ms.dirs.filter(isConfigured).map(normalizeRelPath)
    : ["migrations", "prisma/migrations", "drizzle", "supabase/migrations", "db/migrations"];

  const sqlFiles = [...new Set(candidateDirs.flatMap((d) => collectFiles(path.join(ROOT, d), /\.sql$/i)))];
  if (sqlFiles.length === 0) {
    return { violations: [], skipped: "マイグレーションSQL未作成のためスキップ" };
  }

  const violations = [];
  const allows = [];

  for (const fileAbs of sqlFiles) {
    const relFile = toPosix(path.relative(ROOT, fileAbs));
    const raw = fs.readFileSync(fileAbs, "utf8").replace(/\r\n/g, "\n");
    const rawLines = raw.split("\n");
    const stripped = stripSqlCommentsAndStrings(raw);

    let stmtStart = 0;
    for (let pos = 0; pos <= stripped.length; pos++) {
      if (pos < stripped.length && stripped[pos] !== ";") continue;
      const chunk = stripped.slice(stmtStart, pos);
      const prevStart = stmtStart;
      stmtStart = pos + 1;
      const nonSpaceOffset = chunk.search(/\S/);
      if (nonSpaceOffset === -1) continue;

      const firstCharIdx = prevStart + nonSpaceOffset;
      const lastCharIdx = prevStart + chunk.trimEnd().length - 1;
      const startLine = lineIndexAt(stripped, firstCharIdx);
      const endLine = lineIndexAt(stripped, Math.max(firstCharIdx, lastCharIdx));
      const stmtText = chunk.trim();

      /** @type {Array<{ msg: string, fix: string }>} */
      const hits = [];
      if (/\bDROP\s+TABLE\b/i.test(stmtText)) {
        hits.push({
          msg: "破壊的DDL (DROP TABLE) が検出されました",
          fix: "稼働データの消失を防ぐため二段階移行（参照削除リリース後の別マイグレーション）とし、人間承認済みの場合のみ `-- harness-allow: <5文字以上の理由>` を明記してください",
        });
      }
      if (/\bDROP\s+COLUMN\b/i.test(stmtText)) {
        hits.push({
          msg: "破壊的DDL (DROP COLUMN) が検出されました",
          fix: "後方互換デプロイのため先にアプリ側のカラム参照を廃止し、人間承認済みの削除フェーズのみ `-- harness-allow: <5文字以上の理由>` を明記してください",
        });
      }
      if (/\bTRUNCATE\b/i.test(stmtText)) {
        hits.push({
          msg: "データ全削除DDL (TRUNCATE) が検出されました",
          fix: "マイグレーション内での TRUNCATE を避けてください（人間承認済みの場合のみ `-- harness-allow: <5文字以上の理由>` を明記）",
        });
      }
      if (/^\s*ALTER\s+TABLE\b/i.test(stmtText)) {
        let collapsed = stmtText;
        while (/\([^()]*\)/.test(collapsed)) {
          collapsed = collapsed.replace(/\([^()]*\)/g, "");
        }
        for (const clause of collapsed.split(",")) {
          if (
            /\bADD\s+(?:COLUMN\s+)?(?!(?:CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK)\b)/i.test(clause) &&
            /\bNOT\s+NULL\b/i.test(clause) &&
            !/\b(?:DEFAULT|GENERATED|IDENTITY)\b/i.test(clause)
          ) {
            hits.push({
              msg: "後方互換性のない NOT NULL カラム追加（DEFAULT 未指定）が検出されました",
              fix: "既存行への適用失敗を防ぐため DEFAULT 値を付与するか、NULL許容で追加→バックフィル→NOT NULL制約付与の段階移行にしてください（空テーブル確定時のみ `-- harness-allow: <理由>` 可）",
            });
            break;
          }
        }
      }

      if (hits.length === 0) continue;
      const rangeIndices = [];
      for (let ln = startLine; ln <= endLine; ln++) rangeIndices.push(ln);
      const directive = checkAllowDirective(rawLines, rangeIndices, "--|\\/\\/");

      if (directive.invalidReason) {
        violations.push({
          msg: `${relFile}:${startLine + 1}: harness-allow の理由が不足しています`,
          fix: "`-- harness-allow: <5文字以上の具体的な理由>` を明記してください",
        });
      } else if (directive.allowed) {
        allows.push({ stage: "migration-safety", file: relFile, line: startLine + 1, reason: directive.reason });
      } else {
        for (const h of hits) {
          violations.push({ msg: `${relFile}:${startLine + 1}: ${h.msg}`, fix: h.fix });
        }
      }
    }
  }

  return { violations, allows };
}

// --- Stage 6: custom (project-specific extensible checks) ---
function checkCustom(config) {
  const checks = Array.isArray(config.customChecks) ? config.customChecks : [];
  if (checks.length === 0) {
    return { violations: [], skipped: "customChecks 未設定のためスキップ" };
  }

  const violations = [];
  for (let i = 0; i < checks.length; i++) {
    const item = typeof checks[i] === "string" ? { name: `custom-${i + 1}`, cmd: checks[i] } : checks[i];
    const name = item?.name || `custom-${i + 1}`;
    const rawCmd = item?.cmd;
    if (!isConfigured(rawCmd)) continue;

    const cmd = rawCmd.trim();
    const res = spawnSync(cmd, {
      cwd: ROOT,
      shell: true,
      encoding: "utf8",
      env: { ...process.env, HARNESS_ROOT: ROOT },
    });
    if (res.error) {
      violations.push({
        msg: `customCheck '${name}' の起動に失敗しました: ${res.error.message}`,
        fix: `harness.config.json の customChecks['${name}'] コマンドを確認してください: ${cmd}`,
      });
    } else if (res.status !== 0) {
      const detail = (res.stderr || res.stdout || "").trim().split("\n").slice(0, 3).join(" / ");
      violations.push({
        msg: `customCheck '${name}' が失敗しました (exit ${res.status ?? 1})${detail ? `: ${detail}` : ""}`,
        fix: `個別実行して違反を解消してください: ${cmd}`,
      });
    }
  }

  return { violations };
}

// --- Runner (Fail-Fast by default) ---
function main() {
  const loaded = loadConfig();
  if (!loaded.ok) {
    for (const v of loaded.violations) {
      console.error(`[FAIL:config] ${v.msg}\n  [FIX] ${v.fix}`);
    }
    process.exit(1);
  }
  const config = loaded.config;

  const stageMap = {
    rules: () => checkRules(),
    sdd: () => checkSdd(config),
    trace: () => checkTrace(config),
    "e2e-hygiene": () => checkE2eHygiene(config),
    "migration-safety": () => checkMigrationSafety(config),
    custom: () => checkCustom(config),
  };

  const stagesToRun = selectedStages ?? VALID_STAGES;
  let failedCount = 0;
  const allAllows = [];

  for (const stage of stagesToRun) {
    const res = stageMap[stage]();
    if (Array.isArray(res.allows) && res.allows.length > 0) {
      allAllows.push(...res.allows);
    }
    if (res.violations.length > 0) {
      failedCount++;
      console.error(`\n[FAIL] stage: ${stage} (${res.violations.length}件)`);
      for (const v of res.violations) {
        console.error(`  - ${v.msg}`);
        if (v.fix) console.error(`    [FIX] ${v.fix}`);
      }
      console.error(`  [RE-RUN] node scripts/check-harness.mjs --only=${stage}`);
      if (!runAll) {
        console.error(`\n[check-harness] Fail-Fast: '${stage}' で停止しました（全件確認は --all）。`);
        process.exit(1);
      }
    } else if (res.skipped) {
      console.log(`[SKIP] ${stage}: ${res.skipped}`);
    } else {
      console.log(`[PASS] ${stage}`);
    }
  }

  if (allAllows.length > 0) {
    console.log(`\n[INFO] harness-allow 検出 (${allAllows.length}件):`);
    for (const item of allAllows) {
      console.log(`  - [${item.stage}] ${item.file}:${item.line} - ${item.reason}`);
    }
  }

  if (failedCount > 0) {
    process.exit(1);
  }
  console.log(`\n[check-harness] All checks passed (${stagesToRun.join(", ")}).`);
}

main();
