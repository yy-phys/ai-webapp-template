import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const rootArg = args.find((a) => a.startsWith("--root="));
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(
  rootArg ? rootArg.slice("--root=".length) : process.env.HARNESS_ROOT || path.resolve(scriptDir, "..")
);
const root = pathToFileURL(`${rootDir}${path.sep}`);
const ruleFiles = [
  ".ai-rules/00-core-immutable.md",
  ".ai-rules/10-project-config.md",
  ".ai-rules/20-project-mutable.md",
];
const initCheckedFiles = [
  ".ai-rules/10-project-config.md",
  "docs/PRODUCT_SPEC.md",
  "DESIGN.md",
  "harness.config.json",
  ".github/workflows/ci.yml",
  "README.md",
];
const MAX_MUTABLE_LINES = 50;
const INIT_MARKERS = ["<!-- INIT_REQUIRED -->", "# INIT_REQUIRED"];
const PLACEHOLDER_REGEX = /\{\{[A-Z0-9_]+\}\}/g;

const isCheck = process.argv.includes("--check");
const errors = [];

// 1. 未初期化マーカーとプレースホルダの残存検知（コメント除去前に実施）
for (const filePath of initCheckedFiles) {
  const fullUrl = new URL(filePath, root);
  if (!fs.existsSync(fullUrl)) {
    errors.push(`Missing required file: ${filePath}`);
    continue;
  }
  const raw = fs.readFileSync(fullUrl, "utf8");
  if (filePath.endsWith(".json")) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed._initRequired === true) {
        errors.push(`${filePath} has "_initRequired": true. Remove it after bootstrap.`);
      }
    } catch (err) {
      errors.push(`${filePath} is invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else if (INIT_MARKERS.some((marker) => raw.includes(marker))) {
    errors.push(`${filePath} still contains an init marker. Complete bootstrap first.`);
  }
  const matches = [...new Set(raw.match(PLACEHOLDER_REGEX) ?? [])];
  if (matches.length > 0) {
    errors.push(`${filePath} contains unresolved placeholders: ${matches.join(", ")}`);
  }
}

// 2. --check 時は BOOTSTRAP.md の削除漏れと README.md の未作成も検知
if (isCheck && fs.existsSync(new URL("BOOTSTRAP.md", root))) {
  errors.push("BOOTSTRAP.md still exists. Remove BOOTSTRAP.md after completing initialization.");
}
if (isCheck) {
  const readmeUrl = new URL("README.md", root);
  if (fs.existsSync(readmeUrl) && fs.readFileSync(readmeUrl, "utf8").trim().length === 0) {
    errors.push("README.md is empty. Rewrite README.md for the app during bootstrap.");
  }
}

// 3. ルール結合と 20-project-mutable.md の行数上限チェック
const sections = ruleFiles.map((filePath) => {
  const fullUrl = new URL(filePath, root);
  if (!fs.existsSync(fullUrl)) {
    if (!initCheckedFiles.includes(filePath)) {
      errors.push(`Missing required file: ${filePath}`);
    }
    return "";
  }
  const raw = fs.readFileSync(fullUrl, "utf8").replace(/\r\n/g, "\n");
  const cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (filePath.endsWith("20-project-mutable.md")) {
    const lines = cleaned ? cleaned.split("\n").length : 0;
    if (lines > MAX_MUTABLE_LINES) {
      errors.push(`${filePath} exceeds ${MAX_MUTABLE_LINES} lines (${lines}).`);
    }
  }
  return cleaned;
});

if (errors.length > 0) {
  for (const err of errors) {
    console.error(`[sync-ai-rules] ERROR: ${err}`);
  }
  process.exit(1);
}

const banner =
  '<!-- AUTO-GENERATED FROM .ai-rules/. DO NOT EDIT DIRECTLY. RUN "node scripts/sync-ai-rules.mjs" AFTER UPDATING .ai-rules/ -->';
const output = `${banner}\n\n${sections.join("\n\n---\n\n")}\n`;
const outPath = new URL("AGENTS.md", root);

if (isCheck) {
  const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
  if (current !== output) {
    if (current.replace(/\r\n/g, "\n") === output) {
      console.error(
        "[sync-ai-rules] ERROR: AGENTS.md uses CRLF line endings (LF required). Run: node scripts/sync-ai-rules.mjs"
      );
    } else {
      console.error("[sync-ai-rules] ERROR: AGENTS.md is out of sync. Run: node scripts/sync-ai-rules.mjs");
    }
    process.exit(1);
  }
  process.exit(0);
}

fs.writeFileSync(outPath, output, "utf8");
console.log("Synced .ai-rules/ (00, 10, 20) -> AGENTS.md");
