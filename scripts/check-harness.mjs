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

const VALID_STAGES = [
  "rules",
  "deps",
  "boundary",
  "sdd",
  "trace",
  "ui-catalog",
  "test-hygiene",
  "e2e-hygiene",
  "migration-safety",
  "custom",
];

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
]);

/** @param {string} p */
const toPosix = (p) => p.split(path.sep).join("/");

/** @param {string} p */
const normalizeRelPath = (p) => p.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");

/** @param {string | null | undefined} rel */
const isConfigured = (rel) =>
  typeof rel === "string" && rel.length > 0 && rel !== "該当なし" && !/\{\{[A-Z0-9_]+\}\}/.test(rel);

/** @param {string} dir @param {RegExp} fileRegex */
function collectFiles(dir, fileRegex) {
  if (!fs.existsSync(dir)) return [];
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, fileRegex));
    } else if (fileRegex.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const REGEX_BEFORE_PUNCT = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  "=>",
]);
const REGEX_BEFORE_KEYWORDS = new Set([
  "return",
  "case",
  "throw",
  "in",
  "instanceof",
  "of",
  "typeof",
  "void",
  "delete",
  "new",
  "yield",
  "await",
  "else",
  "do",
]);

/**
 * Strip JS/TS block and line comments while preserving line numbers and skipping
 * string literals, template literals (including `${...}`), and regex literals.
 * @param {string} source
 */
function stripCommentsPreserveLines(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  const len = normalized.length;
  /** @type {string[]} */
  const out = [];
  /** @type {number[]} */
  const templateBraceStack = [];
  let inTemplateText = false;
  /** @type {string | null} */
  let prevToken = null;
  let i = 0;

  const canStartRegex = () =>
    prevToken === null || REGEX_BEFORE_PUNCT.has(prevToken) || REGEX_BEFORE_KEYWORDS.has(prevToken);

  while (i < len) {
    const ch = normalized[i];
    const next = i + 1 < len ? normalized[i + 1] : "";

    if (inTemplateText) {
      if (ch === "\\") {
        out.push(ch);
        if (i + 1 < len) {
          out.push(normalized[i + 1]);
          i += 2;
        } else {
          i++;
        }
        continue;
      }
      if (ch === "`") {
        out.push(ch);
        inTemplateText = false;
        prevToken = "STRING";
        i++;
        continue;
      }
      if (ch === "$" && next === "{") {
        out.push("${");
        templateBraceStack.push(0);
        inTemplateText = false;
        prevToken = "{";
        i += 2;
        continue;
      }
      out.push(ch);
      i++;
      continue;
    }

    // Line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && normalized[i] !== "\n") {
        i++;
      }
      continue;
    }

    // Block comment (preserve newlines and replace other chars with spaces)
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

    // Single or double quoted string literal
    if (ch === "'" || ch === '"') {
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
        if (c === quote || c === "\n") {
          break;
        }
      }
      prevToken = "STRING";
      continue;
    }

    // Template literal start
    if (ch === "`") {
      out.push(ch);
      inTemplateText = true;
      i++;
      continue;
    }

    // Regex literal (single-line, skips escaped chars and [...] character classes)
    if (ch === "/" && canStartRegex()) {
      out.push(ch);
      i++;
      let inCharClass = false;
      while (i < len) {
        const c = normalized[i];
        if (c === "\n") {
          out.push(c);
          i++;
          break;
        }
        if (c === "\\") {
          out.push(c);
          if (i + 1 < len && normalized[i + 1] !== "\n") {
            out.push(normalized[i + 1]);
            i += 2;
          } else {
            i++;
          }
          continue;
        }
        if (c === "[") {
          inCharClass = true;
        } else if (c === "]") {
          inCharClass = false;
        } else if (c === "/" && !inCharClass) {
          out.push(c);
          i++;
          break;
        }
        out.push(c);
        i++;
      }
      prevToken = "REGEX";
      continue;
    }

    // Track braces for template literal interpolations
    if (ch === "{") {
      if (templateBraceStack.length > 0) {
        templateBraceStack[templateBraceStack.length - 1]++;
      }
      out.push(ch);
      prevToken = "{";
      i++;
      continue;
    }
    if (ch === "}") {
      out.push(ch);
      if (templateBraceStack.length > 0) {
        if (templateBraceStack[templateBraceStack.length - 1] === 0) {
          templateBraceStack.pop();
          inTemplateText = true;
          i++;
          continue;
        }
        templateBraceStack[templateBraceStack.length - 1]--;
      }
      prevToken = "}";
      i++;
      continue;
    }

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v") {
      out.push(ch);
      i++;
      continue;
    }

    // Identifier / keyword
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i++;
      while (i < len && /[A-Za-z0-9_$]/.test(normalized[i])) {
        i++;
      }
      const word = normalized.slice(start, i);
      out.push(word);
      prevToken = word;
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch)) {
      const start = i;
      i++;
      while (i < len && /[0-9A-Za-z._]/.test(normalized[i])) {
        i++;
      }
      out.push(normalized.slice(start, i));
      prevToken = "NUMBER";
      continue;
    }

    // Multi-char operators relevant to regex disambiguation (=>, ++, --)
    if ((ch === "=" && next === ">") || (ch === "+" && next === "+") || (ch === "-" && next === "-")) {
      const op = ch + next;
      out.push(op);
      prevToken = op;
      i += 2;
      continue;
    }

    out.push(ch);
    prevToken = ch;
    i++;
  }

  return out.join("");
}

/**
 * Check `<commentPrefix> harness-allow: <reason>` on any of the given 0-based line indices
 * (inline or standalone) or as a standalone comment on the immediately preceding line.
 * Returns { allowed: boolean, invalidReason: boolean, reason: string }
 * @param {string[]} rawLines
 * @param {number[]} lineIndices 0-based
 * @param {string} [commentPrefix] regex source for comment leader (default `\\/\\/`)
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

/** @param {string} text @param {number} index */
function lineIndexAt(text, index) {
  let line = 0;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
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

function getExtRegex(config) {
  const exts = config.sourceExtensions ?? [".ts", ".tsx", ".js", ".jsx"];
  return new RegExp(`(${exts.map((e) => e.replace(".", "\\.")).join("|")})$`);
}

/**
 * Public API ファイル名の配列を拡張子なしのベース名へ正規化する（未設定時は index）。
 * @param {unknown} files @param {RegExp} extRegex
 */
function toPublicApiBases(files, extRegex) {
  const list = Array.isArray(files) ? files.filter(isConfigured) : [];
  const effective = list.length > 0 ? list : ["index"];
  return {
    bases: [...new Set(effective.map((f) => f.replace(extRegex, "").replace(/^\/+|\/+$/g, "")))],
    label: effective.join(" / "),
  };
}

/** @param {string} target @param {string} base @param {string[]} apiBases */
const isPublicApiAt = (target, base, apiBases) =>
  (apiBases.includes("index") && target === base) || apiBases.some((apiBase) => target === `${base}/${apiBase}`);

/**
 * フラットスライス（boundary.sliceDir 直下）を列挙する。
 * @param {any} config
 */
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

// 軽量・ゼロ依存維持のため非バックトラック正規表現で静的import/exportを抽出する。
// 対象構文: ESMの `import "..."`, `import/export [type] ... from "..."`, 静的文字列の `import("...")`
// 既知の限界: CommonJS `require()`、変数/テンプレートリテラルによる動的 `import()`、
// 文字列リテラル内部に書かれた疑似 `import ... from "..."` 記述は精密解析できない。
const IMPORT_RE_SOURCE =
  /\bimport\s+["']([^"']+)["']|\b(?:import|export)\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\*\s+as\s+[\w$]+|\{[^}]*\}))?)\s+from\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g
    .source;

/**
 * エイリアス・相対パスを ROOT 相対の拡張子なしパスへ解決するリゾルバを生成する。
 * @param {any} config @param {RegExp} extRegex
 */
function createResolver(config, extRegex) {
  /** @type {Array<[string, string]>} */
  const aliasEntries = [];
  if (config.aliases && typeof config.aliases === "object" && !Array.isArray(config.aliases)) {
    for (const [prefix, targetDir] of Object.entries(config.aliases)) {
      if (isConfigured(prefix) && isConfigured(targetDir)) {
        aliasEntries.push([prefix, normalizeRelPath(targetDir)]);
      }
    }
  }
  if (isConfigured(config.aliasPrefix) && !aliasEntries.some(([p]) => p === config.aliasPrefix)) {
    aliasEntries.push([config.aliasPrefix, normalizeRelPath(config.srcDir)]);
  }
  aliasEntries.sort((a, b) => b[0].length - a[0].length);

  const stripExt = (p) => p.replace(extRegex, "").replace(/\/$/, "");

  /** @param {string} fromAbs @param {string} specifier */
  const resolveLocal = (fromAbs, specifier) => {
    for (const [prefix, baseDir] of aliasEntries) {
      if (prefix.endsWith("/")) {
        if (specifier.startsWith(prefix)) {
          const rest = specifier.slice(prefix.length).replace(/^\/+/, "");
          const joined = baseDir ? (rest ? `${baseDir}/${rest}` : baseDir) : rest;
          return stripExt(path.posix.normalize(joined));
        }
      } else if (specifier === prefix || specifier.startsWith(`${prefix}/`)) {
        const rest = specifier === prefix ? "" : specifier.slice(prefix.length + 1).replace(/^\/+/, "");
        const joined = baseDir ? (rest ? `${baseDir}/${rest}` : baseDir) : rest;
        return stripExt(path.posix.normalize(joined));
      }
    }
    if (specifier.startsWith(".")) {
      const resolved = path.resolve(path.dirname(fromAbs), specifier);
      return stripExt(toPosix(path.relative(ROOT, resolved)));
    }
    return null;
  };

  return { resolveLocal, createImportRe: () => new RegExp(IMPORT_RE_SOURCE, "g") };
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

// --- Stage 2: deps ---
function checkDeps(config) {
  const configuredManifest = config.deps?.manifest;
  if (configuredManifest === null || configuredManifest === "" || configuredManifest === "該当なし") {
    return { violations: [], skipped: "deps.manifest 未設定のためスキップ" };
  }
  const manifestRel = configuredManifest ?? "package.json";
  if (!isConfigured(manifestRel)) {
    return { violations: [], skipped: "deps.manifest 未設定のためスキップ" };
  }
  if (!manifestRel.endsWith(".json")) {
    return {
      violations: [],
      skipped: `${manifestRel} はJSON以外のマニフェストのため標準deps検査をスキップ（必要時は customChecks で検証）`,
    };
  }
  const manifestPath = path.join(ROOT, manifestRel);
  if (!fs.existsSync(manifestPath)) {
    return { violations: [], skipped: `${manifestRel} 未作成のためスキップ` };
  }
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return {
      violations: [
        {
          msg: `${manifestRel} のJSON構文エラー: ${err instanceof Error ? err.message : String(err)}`,
          fix: `${manifestRel} のJSON構文を修正してください`,
        },
      ],
    };
  }
  const allow = new Set(config.deps?.allowPrerelease ?? []);
  const violations = [];
  const prereleaseRe = /-(alpha|beta|rc|canary|next|dev|preview|experimental)\b/i;

  for (const field of ["dependencies", "devDependencies"]) {
    const deps = pkg[field] ?? {};
    for (const [name, version] of Object.entries(deps)) {
      if (allow.has(name)) continue;
      if (typeof version === "string" && prereleaseRe.test(version)) {
        violations.push({
          msg: `${manifestRel} (${field}): "${name}": "${version}" はプレリリース版です`,
          fix: `互換性のある安定版へ変更してください（固定例外なら 10-project-config.md と harness.config.json の deps.allowPrerelease へ事前承認のうえ記載）`,
        });
      }
    }
  }
  return { violations };
}

// --- Stage 3: boundary ---
function checkBoundary(config) {
  if (!isConfigured(config.srcDir)) {
    return { violations: [], skipped: "srcDir 未設定のためスキップ" };
  }
  const srcAbs = path.join(ROOT, config.srcDir);
  if (!fs.existsSync(srcAbs)) {
    return { violations: [], skipped: `${config.srcDir} 未作成のためスキップ` };
  }

  const extRegex = getExtRegex(config);
  const stripExt = (p) => p.replace(extRegex, "").replace(/\/$/, "");
  const b = config.boundary ?? {};
  const sliceNorm = isConfigured(b.sliceDir) ? normalizeRelPath(b.sliceDir) : null;
  const slicePrefix = sliceNorm ? `${sliceNorm}/` : null;
  const sharedNorm = isConfigured(b.sharedDir) ? normalizeRelPath(b.sharedDir) : null;
  const sharedPrefix = sharedNorm ? `${sharedNorm}/` : null;
  const sharedUiNorm = isConfigured(b.sharedUiDir) ? normalizeRelPath(b.sharedUiDir) : null;
  const sharedUiPrefix = sharedUiNorm ? `${sharedUiNorm}/` : null;
  const sharedDomainNorm = isConfigured(b.sharedDomainDir) ? normalizeRelPath(b.sharedDomainDir) : null;
  const sharedUiForbiddenDirs = [
    ...new Set(
      (Array.isArray(b.sharedUiForbiddenDirs) ? b.sharedUiForbiddenDirs : [])
        .filter(isConfigured)
        .map(normalizeRelPath)
        .filter((d) => d && d !== sharedDomainNorm)
    ),
  ];
  const serverOnlyDirs = [
    ...new Set((Array.isArray(b.serverOnlyDirs) ? b.serverOnlyDirs : []).filter(isConfigured).map(normalizeRelPath)),
  ];
  const appNorm = isConfigured(b.appDir) ? normalizeRelPath(b.appDir) : null;
  const matchesApp = (target) => Boolean(appNorm && (target === appNorm || target.startsWith(`${appNorm}/`)));
  const rawPublicApis = Array.isArray(b.publicApiFiles)
    ? b.publicApiFiles.filter(isConfigured)
    : isConfigured(b.publicApiFile)
      ? [b.publicApiFile]
      : [];
  const { bases: publicApiBases, label: publicApiLabel } = toPublicApiBases(rawPublicApis, extRegex);
  const serverApiBases =
    b.serverPublicApiFiles === null
      ? []
      : Array.isArray(b.serverPublicApiFiles)
        ? [...new Set(b.serverPublicApiFiles.filter(isConfigured).map((f) => stripExt(f).replace(/^\/+|\/+$/g, "")))]
        : publicApiBases.filter((base) => base === "server" || base.endsWith(".server"));
  const clientApiBases = publicApiBases.filter((base) => !serverApiBases.includes(base));
  const clientFileRe =
    b.clientFileRegex === null
      ? null
      : new RegExp(isConfigured(b.clientFileRegex) ? b.clientFileRegex : "\\.client\\.(?:ts|tsx|js|jsx)$");
  const sliceDependencies =
    b.sliceDependencies && typeof b.sliceDependencies === "object" && !Array.isArray(b.sliceDependencies)
      ? b.sliceDependencies
      : null;
  const forbiddenTargets = b.forbiddenTargets ?? [];
  const { resolveLocal, createImportRe } = createResolver(config, extRegex);

  /** @param {string} relPath */
  const getSliceName = (relPath) => {
    if (!slicePrefix || !relPath.startsWith(slicePrefix)) return null;
    const seg = relPath.slice(slicePrefix.length).split("/")[0];
    return seg || null;
  };

  /** @param {string} target @param {string | null} toSlice */
  const isServerOnlyTarget = (target, toSlice) => {
    if (/\.server$/.test(target)) return true;
    if (serverOnlyDirs.some((d) => target === d || target.startsWith(`${d}/`))) return true;
    if (toSlice && slicePrefix && serverApiBases.some((sb) => target === `${slicePrefix}${toSlice}/${sb}`)) {
      return true;
    }
    return false;
  };

  const violations = [];
  const allows = [];

  const matchesForbiddenTarget = (target, ng) => {
    const normalizedNg = normalizeRelPath(ng);
    if (!normalizedNg) return false;
    if (normalizedNg.includes("/")) {
      return target === normalizedNg || target.startsWith(`${normalizedNg}/`);
    }
    return (
      target === normalizedNg ||
      target.startsWith(`${normalizedNg}/`) ||
      target.includes(`/${normalizedNg}/`) ||
      target.endsWith(`/${normalizedNg}`)
    );
  };

  const importRe = createImportRe();

  /** @type {Map<string, Map<string, Array<{ file: string, line: number, specifier: string, directive: { allowed: boolean, invalidReason: boolean, reason: string } }>>>} */
  const sliceEdgeRefs = new Map();

  for (const fileAbs of collectFiles(srcAbs, extRegex)) {
    const relFile = toPosix(path.relative(ROOT, fileAbs));
    const raw = fs.readFileSync(fileAbs, "utf8").replace(/\r\n/g, "\n");
    const rawLines = raw.split("\n");
    const stripped = stripCommentsPreserveLines(raw);

    const fromSlice = getSliceName(relFile);
    const relNoExt = stripExt(relFile);
    const isShared = sharedPrefix ? relFile.startsWith(sharedPrefix) : false;
    const isSharedUi = sharedUiPrefix ? relFile.startsWith(sharedUiPrefix) : false;
    const isSharedDomain = sharedDomainNorm
      ? relFile === sharedDomainNorm || relFile.startsWith(`${sharedDomainNorm}/`)
      : false;
    const isAnyShared = isShared || isSharedUi || isSharedDomain;
    const sharedLayerLabel = isShared ? b.sharedDir : isSharedUi ? b.sharedUiDir : b.sharedDomainDir;

    const isUseClient = /^\s*["']use client["']\s*;?/.test(stripped);
    const isClientNamed = Boolean(clientFileRe && clientFileRe.test(relFile));
    const isClientSliceBarrel = Boolean(
      fromSlice &&
        slicePrefix &&
        serverApiBases.length > 0 &&
        clientApiBases.some((ab) => relNoExt === `${slicePrefix}${fromSlice}/${ab}`)
    );
    const clientSourceLabel = isUseClient
      ? `"use client" モジュール (${relFile})`
      : isClientNamed
        ? `クライアント専用ファイル (${relFile})`
        : isClientSliceBarrel
          ? `クライアント公開口 (${relFile})`
          : isSharedUi
            ? `共有UI (${b.sharedUiDir})`
            : null;

    importRe.lastIndex = 0;
    let m;
    while ((m = importRe.exec(stripped)) !== null) {
      const specifier = m[1] || m[2] || m[3];
      if (!specifier) continue;
      const target = resolveLocal(fileAbs, specifier);
      if (!target) continue;

      let problem = null;
      let fix = null;

      for (const ng of forbiddenTargets) {
        if (matchesForbiddenTarget(target, ng)) {
          problem = `禁止領域 '${ng}' を参照しています (${specifier})`;
          fix = `参照を削除し、現行の共有領域または対象スライス内の実装へ置き換えてください`;
          break;
        }
      }

      if (!problem && isAnyShared) {
        const dependsOnSlice =
          slicePrefix && (target === slicePrefix.slice(0, -1) || target.startsWith(slicePrefix));
        const dependsOnApp = matchesApp(target);
        if (dependsOnSlice || dependsOnApp) {
          problem = `共有領域 (${sharedLayerLabel}) はスライス/アプリ層へ依存できません (${specifier})`;
          fix = `依存方向を逆転させるか、共通型・インターフェースを共有領域へ移動してください`;
        }
      }

      if (!problem && fromSlice && matchesApp(target)) {
        problem = `スライス '${fromSlice}' はアプリ合成層 (${b.appDir}) へ依存できません (${specifier})`;
        fix = `アプリ層への逆依存を削除し、必要な依存は Props/引数または共有領域経由で受け取ってください`;
      }

      if (!problem && isSharedUi && sharedDomainNorm && (target === sharedDomainNorm || target.startsWith(`${sharedDomainNorm}/`))) {
        problem = `共有UI (${b.sharedUiDir}) は共有ドメイン (${b.sharedDomainDir}) へ直接依存できません (${specifier})`;
        fix = `UIプリミティブは純粋なProps受け取りに留め、ドメイン値の変換は呼び出し側スライスで行ってください`;
      }

      if (!problem && isSharedUi && sharedUiForbiddenDirs.length > 0) {
        const hitDir = sharedUiForbiddenDirs.find((d) => target === d || target.startsWith(`${d}/`));
        if (hitDir) {
          problem = `共有UI (${b.sharedUiDir}) は非UI共有領域 (${hitDir}) へ直接依存できません (${specifier})`;
          fix = `UIプリミティブからDB/サーバー共有領域への参照を削除し、必要な値はProps経由で受け取ってください`;
        }
      }

      const toSlice = getSliceName(target);

      if (!problem && clientSourceLabel && isServerOnlyTarget(target, toSlice)) {
        problem = `${clientSourceLabel} からサーバー専用モジュール (${specifier}) を参照できません`;
        fix = `サーバー処理は server.ts / API / Server Action 側で実行し、クライアント公開口 (index.ts) やクライアントコードへサーバー実装を漏らさないでください`;
      }

      if (!problem && toSlice && fromSlice !== toSlice) {
        const toBase = `${slicePrefix}${toSlice}`;
        if (!isPublicApiAt(target, toBase, publicApiBases)) {
          problem = `別スライス '${toSlice}' の内部実装 (${specifier}) を直接参照しています`;
          fix = `'${toBase}' の Public API (${publicApiLabel}) 経由で参照するか、共通ロジックを共有領域へ移すか、軽微な重複を許容してください`;
        } else if (fromSlice) {
          if (sliceDependencies) {
            const allowedDeps = Array.isArray(sliceDependencies[fromSlice]) ? sliceDependencies[fromSlice] : [];
            if (!allowedDeps.includes(toSlice)) {
              problem = `スライス '${fromSlice}' -> '${toSlice}' の依存が boundary.sliceDependencies に宣言されていません (${specifier})`;
              fix = `スライス間の結合が妥当な場合のみ harness.config.json の boundary.sliceDependencies.${fromSlice} へ合意のうえ追加し、不要なら共有領域への抽出または疎結合化を検討してください`;
            }
          }
          const startLine = lineIndexAt(stripped, m.index);
          const endLine = lineIndexAt(stripped, m.index + m[0].length - 1);
          const directive = checkAllowDirective(rawLines, [startLine, endLine]);
          let targetsMap = sliceEdgeRefs.get(fromSlice);
          if (!targetsMap) {
            targetsMap = new Map();
            sliceEdgeRefs.set(fromSlice, targetsMap);
          }
          let refs = targetsMap.get(toSlice);
          if (!refs) {
            refs = [];
            targetsMap.set(toSlice, refs);
          }
          refs.push({ file: relFile, line: startLine + 1, specifier, directive });
        }
      }

      if (problem) {
        const startLine = lineIndexAt(stripped, m.index);
        const endLine = lineIndexAt(stripped, m.index + m[0].length - 1);
        const directive = checkAllowDirective(rawLines, [startLine, endLine]);
        if (directive.invalidReason) {
          violations.push({
            msg: `${relFile}:${startLine + 1}: harness-allow の理由が不足しています`,
            fix: `\`// harness-allow: <5文字以上の具体的な理由>\` を明記してください`,
          });
        } else if (directive.allowed) {
          allows.push({ stage: "boundary", file: relFile, line: startLine + 1, reason: directive.reason });
        } else {
          violations.push({ msg: `${relFile}:${startLine + 1}: ${problem}`, fix });
        }
      }
    }
  }

  // スライス間の循環依存検知（Public API 経由の相互依存を防止）
  if (sliceEdgeRefs.size > 0) {
    const canReach = (adjMap, start, goal) => {
      const visited = new Set();
      const queue = [start];
      while (queue.length > 0) {
        const cur = queue.shift();
        if (cur === goal) return true;
        if (visited.has(cur)) continue;
        visited.add(cur);
        for (const next of adjMap.get(cur) ?? []) {
          if (!visited.has(next)) queue.push(next);
        }
      }
      return false;
    };

    const fullAdj = new Map();
    const activeAdj = new Map();
    for (const [from, targetsMap] of sliceEdgeRefs.entries()) {
      const fullTargets = [...targetsMap.keys()].sort();
      fullAdj.set(from, fullTargets);
      const activeTargets = [];
      for (const to of fullTargets) {
        const refs = targetsMap.get(to);
        const allAllowed = refs.every((r) => r.directive.allowed);
        if (!allAllowed) {
          activeTargets.push(to);
        }
      }
      activeAdj.set(from, activeTargets);
    }

    // 循環を解消している harness-allow をサマリー計上、理由不足は違反計上
    for (const [from, targetsMap] of sliceEdgeRefs.entries()) {
      for (const [to, refs] of targetsMap.entries()) {
        if (!canReach(fullAdj, to, from)) continue;
        for (const ref of refs) {
          if (ref.directive.invalidReason) {
            violations.push({
              msg: `${ref.file}:${ref.line}: harness-allow の理由が不足しています`,
              fix: `\`// harness-allow: <5文字以上の具体的な理由>\` を明記してください`,
            });
          } else if (ref.directive.allowed) {
            allows.push({ stage: "boundary", file: ref.file, line: ref.line, reason: ref.directive.reason });
          }
        }
      }
    }

    const state = new Map();
    const stack = [];
    const seenCycles = new Set();
    const nodes = [...activeAdj.keys()].sort();
    const sharedHint = b.sharedDomainDir || b.sharedDir || "共有領域";

    const dfs = (u) => {
      state.set(u, 1);
      stack.push(u);
      for (const v of activeAdj.get(u) ?? []) {
        const st = state.get(v) ?? 0;
        if (st === 1) {
          const cycleNodes = stack.slice(stack.indexOf(v));
          let minIdx = 0;
          for (let i = 1; i < cycleNodes.length; i++) {
            if (cycleNodes[i] < cycleNodes[minIdx]) minIdx = i;
          }
          const canonical = [...cycleNodes.slice(minIdx), ...cycleNodes.slice(0, minIdx)];
          const key = canonical.join("->");
          if (!seenCycles.has(key)) {
            seenCycles.add(key);
            const firstRef = sliceEdgeRefs.get(u)?.get(v)?.find((r) => !r.directive.allowed);
            const loc = firstRef ? `${firstRef.file}:${firstRef.line}: ` : "";
            const chain = [...canonical, canonical[0]].join(" -> ");
            violations.push({
              msg: `${loc}スライス間の循環依存が検出されました (${chain})`,
              fix: `共通ドメインや型を ${sharedHint} へ切り出すか、スライス間の依存方向を一方向に整理してください`,
            });
          }
        } else if (st === 0 && activeAdj.has(v)) {
          dfs(v);
        }
      }
      stack.pop();
      state.set(u, 2);
    };

    for (const node of nodes) {
      if ((state.get(node) ?? 0) === 0) {
        dfs(node);
      }
    }
  }

  return { violations, allows };
}

// --- Stage 4: sdd ---
function checkSdd(config) {
  const sliceDirRel = config.boundary?.sliceDir;
  if (!isConfigured(sliceDirRel)) {
    return { violations: [], skipped: "sliceDir 未設定のためスキップ" };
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

  const normSliceDir = normalizeRelPath(sliceDirRel);
  for (const sliceName of listSubdirs(sliceAbs)) {
    const dirAbs = path.join(sliceAbs, sliceName);
    const relDir = `${normSliceDir}/${sliceName}`;

    // 1. SPEC.md 存在・行数チェック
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
          fix: `Living Spec を20〜30行程度の現行仕様へ簡潔に整理してください`,
        });
      }
    }

    // 2. テストファイル存在チェック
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
        fix: `${relDir}/${specName} の主要導線・異常系を検証する E2E テスト（*.e2e.*）を追加してください（UIを持たない純粋ドメイン/API専用スライスのみ harness.config.json の sdd.e2eExemptSlices へ明示登録可）`,
      });
    }
  }

  return { violations };
}

// --- Stage 5: trace (bidirectional SPEC.md AC-* <-> slice test traceability) ---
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
  const activeTestCallRe = /\b(?:test|it)(?:\.(?:concurrent|sequential|each|for))?\s*\(/;
  const skippedCallRe = /\b(?:test|it|describe)\.(?:skip|todo|fixme)\s*\(/;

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
      const stripped = stripCommentsPreserveLines(raw);
      const strippedLines = stripped.split("\n");
      const hasActiveTest = activeTestCallRe.test(stripped);
      /** @type {Set<number>} */
      const skippedLines = new Set();

      for (let i = 0; i < strippedLines.length; i++) {
        if (!skippedCallRe.test(strippedLines[i])) continue;
        skippedLines.add(i);
        const checkIdxs = i > 0 && /^\s*\/\//.test(rawLines[i - 1]) ? [i - 1, i] : [i];
        for (const idx of checkIdxs) {
          skippedLines.add(idx);
          for (const id of (rawLines[idx] ?? "").match(acRe) ?? []) {
            violations.push({
              msg: `${relFile}:${idx + 1}: 仕様トレース対象テスト (${id}) で .skip / .todo / .fixme は使用できません`,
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

// --- Stage 5: ui-catalog ---
function checkUiCatalog(config) {
  const ui = config.uiCatalog;
  if (!ui || ui.enabled === false || !isConfigured(ui.dir) || !isConfigured(ui.catalogFile)) {
    return { violations: [], skipped: "uiCatalog 無効または未設定のためスキップ" };
  }
  const dirAbs = path.join(ROOT, ui.dir);
  const catalogAbs = path.join(ROOT, ui.catalogFile);
  if (!fs.existsSync(dirAbs)) {
    return { violations: [], skipped: `${ui.dir} 未作成のためスキップ` };
  }
  if (!fs.existsSync(catalogAbs)) {
    return {
      violations: [
        {
          msg: `共有UIカタログ ${ui.catalogFile} が存在しません`,
          fix: `${ui.dir} の全UI部品を再エクスポートする ${ui.catalogFile} を作成してください`,
        },
      ],
    };
  }

  const catalogRaw = stripCommentsPreserveLines(fs.readFileSync(catalogAbs, "utf8"));
  const catalogDirAbs = path.dirname(catalogAbs);
  const exts = config.sourceExtensions ?? [".ts", ".tsx", ".js", ".jsx"];
  const extRegex = new RegExp(`(${exts.map((e) => e.replace(".", "\\.")).join("|")})$`);
  const ignoreRe = new RegExp(ui.ignoreRegex ?? "(index\\.|\\.(test|spec|e2e|stories)\\.|\\.d\\.ts$)");

  const stripExt = (p) => p.replace(extRegex, "").replace(/\/$/, "");
  const reExportRe =
    /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+["']([^"']+)["']/g;
  /** @type {Set<string>} */
  const exportedTargets = new Set();
  let m;
  while ((m = reExportRe.exec(catalogRaw)) !== null) {
    const specifier = m[1];
    if (!specifier || !specifier.startsWith(".")) continue;
    const resolved = toPosix(path.resolve(catalogDirAbs, specifier));
    exportedTargets.add(stripExt(resolved));
  }

  const violations = [];
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    if (path.resolve(dirAbs, entry.name) === path.resolve(catalogAbs)) continue;
    if (entry.isDirectory()) {
      const folderName = entry.name;
      if (folderName.startsWith(".") || folderName.startsWith("_")) continue;
      const folderAbs = toPosix(path.resolve(dirAbs, folderName));
      const isExported =
        exportedTargets.has(folderAbs) ||
        [...exportedTargets].some((t) => t.startsWith(`${folderAbs}/`));
      if (!isExported) {
        const relSpec = toPosix(path.relative(catalogDirAbs, path.resolve(dirAbs, folderName)));
        const importHint = relSpec.startsWith(".") ? relSpec : `./${relSpec}`;
        violations.push({
          msg: `共有UI '${ui.dir}/${folderName}' が ${ui.catalogFile} からエクスポートされていません`,
          fix: `${ui.catalogFile} に \`export * from "${importHint}";\` 等を追加してカタログを同期してください`,
        });
      }
      continue;
    }
    if (!extRegex.test(entry.name) || ignoreRe.test(entry.name)) continue;
    const base = entry.name.replace(extRegex, "");
    const fileBaseAbs = toPosix(path.resolve(dirAbs, base));
    if (!exportedTargets.has(fileBaseAbs)) {
      const relSpec = toPosix(path.relative(catalogDirAbs, path.resolve(dirAbs, base)));
      const importHint = relSpec.startsWith(".") ? relSpec : `./${relSpec}`;
      violations.push({
        msg: `共有UI '${ui.dir}/${entry.name}' が ${ui.catalogFile} からエクスポートされていません`,
        fix: `${ui.catalogFile} に \`export * from "${importHint}";\` を追加してカタログを同期してください`,
      });
    }
  }

  return { violations };
}

/**
 * コメント除去済みテストコードを行単位でパターン検査し、harness-allow を集計する共通ヘルパー。
 * @param {string} stage
 * @param {string[]} files
 * @param {Array<{ re: RegExp, allowable: boolean, msg: string, fix: string }>} patterns
 */
function scanFilesWithLineRules(stage, files, patterns) {
  const violations = [];
  const allows = [];
  for (const fileAbs of files) {
    const relFile = toPosix(path.relative(ROOT, fileAbs));
    const raw = fs.readFileSync(fileAbs, "utf8").replace(/\r\n/g, "\n");
    const rawLines = raw.split("\n");
    const strippedLines = stripCommentsPreserveLines(raw).split("\n");

    for (let i = 0; i < strippedLines.length; i++) {
      const line = strippedLines[i];
      for (const rule of patterns) {
        if (!rule.re.test(line)) continue;
        if (!rule.allowable) {
          violations.push({ msg: `${relFile}:${i + 1}: ${rule.msg}`, fix: rule.fix });
          continue;
        }
        const directive = checkAllowDirective(rawLines, [i]);
        if (directive.invalidReason) {
          violations.push({
            msg: `${relFile}:${i + 1}: harness-allow の理由が不足しています`,
            fix: "`// harness-allow: <5文字以上の具体的な理由>` を明記してください",
          });
        } else if (directive.allowed) {
          allows.push({ stage, file: relFile, line: i + 1, reason: directive.reason });
        } else {
          violations.push({ msg: `${relFile}:${i + 1}: ${rule.msg}`, fix: rule.fix });
        }
      }
    }
  }
  return { violations, allows };
}

// --- Stage 7: test-hygiene (unit / integration test hygiene & anti-mock-escape) ---
function checkTestHygiene(config) {
  const th = config.testHygiene ?? {};
  if (th.enabled === false) {
    return { violations: [], skipped: "testHygiene 無効のためスキップ" };
  }
  const configuredDirs = Array.isArray(th.dirs)
    ? th.dirs.filter(isConfigured).map(normalizeRelPath)
    : isConfigured(config.srcDir)
      ? [normalizeRelPath(config.srcDir)]
      : [];
  if (configuredDirs.length === 0) {
    return { violations: [], skipped: "srcDir 未設定のためスキップ" };
  }

  const sdd = config.sdd ?? {};
  const unitRe = new RegExp(th.fileRegex ?? sdd.unitTestRegex ?? "\\.(test|spec)\\.(ts|tsx|js|jsx)$");
  const e2eRe = new RegExp(sdd.e2eTestRegex ?? "\\.e2e\\.(ts|tsx|js|jsx)$");

  const files = [
    ...new Set(
      configuredDirs.flatMap((d) =>
        collectFiles(path.join(ROOT, d), /.*/).filter(
          (f) => unitRe.test(path.basename(f)) && !e2eRe.test(path.basename(f))
        )
      )
    ),
  ];
  if (files.length === 0) {
    return { violations: [], skipped: "単体/結合テストファイル未作成のためスキップ" };
  }

  const patterns = [
    {
      re: /\b(?:test|describe|it)\.only\s*\(/,
      allowable: false,
      msg: ".only() が残っています",
      fix: ".only() を削除し、全テストが実行される状態に戻してください",
    },
    {
      re: /\b(?:test|describe|it)\.(?:skip|fixme|todo)\s*\(/,
      allowable: true,
      msg: ".skip() / .fixme() / .todo() が含まれています",
      fix: "テストを実装・有効化してください（一時的な環境制約のみ `// harness-allow: <5文字以上の具体的な理由>` を明記）",
    },
  ];
  if (th.forbidMocks !== false) {
    patterns.push({
      re: /\b(?:vi|vitest|jest)\.(?:mock|doMock|unstable_mockModule)\s*\(|\bmock\.module\s*\(/,
      allowable: true,
      msg: "モジュールモック（vi.mock / jest.mock 等）が検出されました",
      fix: "内部実装・DB・認可のモック逃避は避け、実DB/実ハンドラを通す結合テストまたは純粋関数テストへ置き換えてください（決済・メール等の外部通信境界スタブのみ `// harness-allow: <5文字以上の具体的な理由>` を明記）",
    });
  }

  return scanFilesWithLineRules("test-hygiene", files, patterns);
}

// --- Stage 8: e2e-hygiene ---
function checkE2eHygiene(config) {
  const dirs = (config.e2eHygiene?.dirs ?? []).filter(isConfigured);
  const fileRe = new RegExp(config.e2eHygiene?.fileRegex ?? "\\.e2e\\.(ts|tsx|js|jsx)$");

  const files = [...new Set(dirs.flatMap((d) => collectFiles(path.join(ROOT, d), fileRe)))];
  if (files.length === 0) {
    return { violations: [], skipped: "E2Eテストファイル未作成のためスキップ" };
  }

  const patterns = [
    {
      re: /\b(?:test|describe|it)\.only\s*\(/,
      allowable: false,
      msg: ".only() が残っています",
      fix: ".only() を削除し、全テストが実行される状態に戻してください",
    },
    {
      re: /\b(?:test|describe|it)\.(?:skip|fixme)\s*\(/,
      allowable: true,
      msg: ".skip() / .fixme() が含まれています",
      fix: "テストを修正して有効化してください（一時的な環境制約のみ `// harness-allow: <理由>` を明記）",
    },
    {
      re: /\bwaitForTimeout\s*\(|\bnew\s+Promise\s*\(\s*(?:\([^)]*\)|[a-zA-Z0-9_]+)\s*=>\s*setTimeout\b/,
      allowable: true,
      msg: "固定時間待機（waitForTimeout / sleep）が検出されました",
      fix: "アクセシビリティ基準のロケータ（getByRole等）と自動待機・状態アサーション（expect(...).toBeVisible()等）へ置き換えてください",
    },
  ];

  return scanFilesWithLineRules("e2e-hygiene", files, patterns);
}

// --- Stage 9: migration-safety (Fail-Closed destructive SQL DDL guard) ---
function stripSqlCommentsAndStrings(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  const len = normalized.length;
  /** @type {string[]} */
  const out = [];
  let i = 0;
  while (i < len) {
    const ch = normalized[i];
    const next = i + 1 < len ? normalized[i + 1] : "";
    // Line comment `-- ...`
    if (ch === "-" && next === "-") {
      out.push("  ");
      i += 2;
      while (i < len && normalized[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    // Block comment `/* ... */`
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
    // Single-quoted string literal `'...'` (with `''` or `\'` escape) -> blank interior to prevent false positives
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

    // `;` 区切りでステートメントと対応行範囲を抽出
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

// --- Stage 10: custom (project-specific extensible checks) ---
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
    deps: () => checkDeps(config),
    boundary: () => checkBoundary(config),
    sdd: () => checkSdd(config),
    trace: () => checkTrace(config),
    "ui-catalog": () => checkUiCatalog(config),
    "test-hygiene": () => checkTestHygiene(config),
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
