import path from "node:path";

/** @param {string} p */
export const toPosix = (p) => p.split(path.sep).join("/");

/** @param {string} p */
export const normalizeRelPath = (p) => p.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");

/** @param {unknown} rel */
export const isConfigured = (rel) =>
  typeof rel === "string" && rel.trim().length > 0 && rel.trim() !== "該当なし" && !/\{\{[A-Z0-9_]+\}\}/.test(rel);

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
export function stripCommentsPreserveLines(source) {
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

// 軽量・ゼロ依存維持のため非バックトラック正規表現で静的import/exportを抽出する。
// 対象構文: ESMの `import "..."`, `import/export [type] ... from "..."`, 静的文字列の `import("...")`
// 既知の限界: CommonJS `require()`、変数/テンプレートリテラルによる動的 `import()`、
// 文字列リテラル内部に書かれた疑似 `import ... from "..."` 記述は精密解析できない。
export const IMPORT_RE_SOURCE =
  /\bimport\s+["']([^"']+)["']|\b(?:import|export)\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\*\s+as\s+[\w$]+|\{[^}]*\}))?)\s+from\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g
    .source;

/** @param {any} config */
export function getExtRegex(config) {
  const exts = config.sourceExtensions ?? [".ts", ".tsx", ".js", ".jsx"];
  return new RegExp(`(${exts.map((e) => e.replace(".", "\\.")).join("|")})$`);
}

/**
 * エイリアス・相対パスを rootDir 相対の拡張子なしパスへ解決するリゾルバを生成する。
 * @param {string} rootDir @param {any} config @param {RegExp} extRegex
 */
export function createResolver(rootDir, config, extRegex) {
  /** @type {Array<[string, string]>} */
  const aliasEntries = [];
  if (config.aliases && typeof config.aliases === "object" && !Array.isArray(config.aliases)) {
    for (const [prefix, targetDir] of Object.entries(config.aliases)) {
      if (isConfigured(prefix) && isConfigured(targetDir)) {
        aliasEntries.push([prefix, normalizeRelPath(targetDir)]);
      }
    }
  }
  if (
    isConfigured(config.aliasPrefix) &&
    isConfigured(config.srcDir) &&
    !aliasEntries.some(([p]) => p === config.aliasPrefix)
  ) {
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
      return stripExt(toPosix(path.relative(rootDir, resolved)));
    }
    return null;
  };

  return { resolveLocal, createImportRe: () => new RegExp(IMPORT_RE_SOURCE, "g") };
}
