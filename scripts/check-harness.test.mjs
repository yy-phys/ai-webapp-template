import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CHECK_HARNESS = path.join(SCRIPT_DIR, "check-harness.mjs");
const SYNC_AI_RULES = path.join(SCRIPT_DIR, "sync-ai-rules.mjs");
const VERIFY_TASK = path.join(SCRIPT_DIR, "verify-task.mjs");
const VERIFY_FULL = path.join(SCRIPT_DIR, "verify-full.mjs");

/**
 * Create an isolated temp workspace populated with the given relative files.
 * @param {Record<string, string>} files
 */
function createWorkspace(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-webapp-harness-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return dir;
}

/**
 * @param {string} scriptPath
 * @param {string} rootDir
 * @param {string[]} extraArgs
 */
function runNode(scriptPath, rootDir, extraArgs = []) {
  return spawnSync(process.execPath, [scriptPath, `--root=${rootDir}`, ...extraArgs], {
    encoding: "utf8",
    env: { ...process.env, HARNESS_ROOT: rootDir },
  });
}

function baseConfig(overrides = {}) {
  return {
    srcDir: "src",
    aliasPrefix: "@/",
    sourceExtensions: [".ts", ".tsx", ".js", ".jsx"],
    boundary: {
      sliceDir: "src/features",
      publicApiFiles: ["index.ts", "server.ts"],
      sharedDir: "src/shared",
      sharedUiDir: "src/shared/ui",
      sharedDomainDir: "src/shared/domain",
      appDir: "src/app",
      forbiddenTargets: ["_archive"],
      ...(overrides.boundary ?? {}),
    },
    sdd: {
      productSpecPath: "docs/PRODUCT_SPEC.md",
      specFileName: "SPEC.md",
      maxSpecLines: 50,
      unitTestRegex: "\\.(test|spec)\\.(ts|tsx|js|jsx)$",
      e2eTestRegex: "\\.e2e\\.(ts|tsx|js|jsx)$",
      requireUnitTest: true,
      requireE2eTest: true,
      e2eExemptSlices: [],
      ...(overrides.sdd ?? {}),
    },
    uiCatalog: {
      enabled: true,
      dir: "src/shared/ui",
      catalogFile: "src/shared/ui/index.ts",
      ignoreRegex: "(index\\.|\\.(test|spec|e2e|stories)\\.|\\.d\\.ts$)",
      ...(overrides.uiCatalog ?? {}),
    },
    e2eHygiene: {
      dirs: ["src/features", "e2e"],
      fileRegex: "\\.e2e\\.(ts|tsx|js|jsx)$",
      ...(overrides.e2eHygiene ?? {}),
    },
    deps: {
      manifest: "package.json",
      allowPrerelease: [],
      ...(overrides.deps ?? {}),
    },
    verify: overrides.verify ?? {
      task: [
        {
          name: "unit",
          cmd: `${process.execPath} -e "console.log('unit:{slice}')"`,
          cmdWhenNoSlice: `${process.execPath} -e "console.log('unit:all')"`,
        },
      ],
      full: [{ name: "all", cmd: `${process.execPath} -e "console.log('full:ok')"` }],
    },
  };
}

test("boundary: ReDoS regression guard finishes quickly on long export line", () => {
  const longParams = Array.from({ length: 120 }, (_, i) => `param${i}: string`).join(", ");
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/features/alpha/service.ts": `export function veryLongSignature(${longParams}) { return true; }\n`,
  });
  try {
    const start = Date.now();
    const res = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    const elapsed = Date.now() - start;
    assert.equal(res.status, 0, res.stderr);
    assert.ok(elapsed < 2000, `Expected fast boundary check, took ${elapsed}ms`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary: supports dual publicApiFiles (index.ts + server.ts) and blocks internals", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/features/alpha/index.ts": "export const ui = 1;\n",
    "src/features/alpha/server.ts": "export const api = 1;\n",
    "src/features/alpha/internal.ts": "export const secret = 1;\n",
    "src/features/beta/good.ts": [
      'import { ui } from "../alpha";',
      'import { ui as ui2 } from "../alpha/index";',
      'import { api } from "../alpha/server";',
      "export const ok = [ui, ui2, api];",
    ].join("\n"),
  });
  try {
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(okRes.status, 0, okRes.stderr);

    fs.writeFileSync(
      path.join(dir, "src/features/beta/bad.ts"),
      'import { secret } from "../alpha/internal";\nexport const x = secret;\n',
      "utf8"
    );
    const badRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(badRes.status, 1);
    assert.match(badRes.stderr, /別スライス 'alpha' の内部実装/);
    assert.match(badRes.stderr, /index\.ts \/ server\.ts/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary: backward compatible with singular publicApiFile and strict when index is omitted", () => {
  const dirCompat = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig(),
      boundary: {
        sliceDir: "src/features",
        publicApiFile: "index.ts",
        sharedDir: "src/shared",
        sharedUiDir: "src/shared/ui",
        sharedDomainDir: "src/shared/domain",
        appDir: "src/app",
        forbiddenTargets: ["_archive"],
      },
    }),
    "src/features/alpha/index.ts": "export const ui = 1;\n",
    "src/features/beta/use.ts": 'import { ui } from "../alpha";\nexport const v = ui;\n',
  });
  const dirServerOnly = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig({ boundary: { publicApiFiles: ["server.ts"] } })),
    "src/features/alpha/server.ts": "export const api = 1;\n",
    "src/features/beta/use.ts": 'import { api } from "../alpha";\nexport const v = api;\n',
  });
  try {
    assert.equal(runNode(CHECK_HARNESS, dirCompat, ["--only=boundary"]).status, 0);
    const serverOnlyRes = runNode(CHECK_HARNESS, dirServerOnly, ["--only=boundary"]);
    assert.equal(serverOnlyRes.status, 1);
    assert.match(serverOnlyRes.stderr, /別スライス 'alpha' の内部実装/);
  } finally {
    fs.rmSync(dirCompat, { recursive: true, force: true });
    fs.rmSync(dirServerOnly, { recursive: true, force: true });
  }
});

test("boundary: enforces forbidden targets, shared isolation, sharedUiForbiddenDirs, and harness-allow summary", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({ boundary: { sharedUiForbiddenDirs: ["src/shared/db"] } })
    ),
    "src/shared/ui/Button.tsx": 'import { calc } from "../domain/calc";\nexport const B = () => calc;\n',
    "src/shared/ui/Table.tsx": 'import { db } from "../db";\nexport const T = () => db;\n',
    "src/shared/domain/calc.ts": 'import { x } from "../../features/alpha/index";\nexport const calc = x;\n',
    "src/features/alpha/index.ts": 'import { old } from "../_archive/old";\nexport const x = old;\n',
  });
  try {
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /共有UI .* は共有ドメイン/);
    assert.match(failRes.stderr, /共有UI .* は非UI共有領域 \(src\/shared\/db\)/);
    assert.match(failRes.stderr, /共有領域 .* はスライス\/アプリ層へ依存できません/);
    assert.match(failRes.stderr, /禁止領域 '_archive'/);

    // Replace with valid harness-allow reason and verify summary output
    fs.rmSync(path.join(dir, "src/shared/ui/Button.tsx"));
    fs.rmSync(path.join(dir, "src/shared/ui/Table.tsx"));
    fs.rmSync(path.join(dir, "src/shared/domain/calc.ts"));
    fs.writeFileSync(
      path.join(dir, "src/features/alpha/index.ts"),
      'import { old } from "../_archive/old"; // harness-allow: 一時的な移行互換テスト用\nexport const x = old;\n',
      "utf8"
    );
    const allowRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(allowRes.status, 0, allowRes.stderr);
    assert.match(allowRes.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
    assert.match(allowRes.stdout, /一時的な移行互換テスト用/);

    // Invalid short reason must fail
    fs.writeFileSync(
      path.join(dir, "src/features/alpha/index.ts"),
      'import { old } from "../_archive/old"; // harness-allow: ok\nexport const x = old;\n',
      "utf8"
    );
    const shortRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(shortRes.status, 1);
    assert.match(shortRes.stderr, /harness-allow の理由が不足/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary: blocks slice -> appDir reverse dependency and cross-slice circular dependencies", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/app/index.ts": "export const shell = 1;\n",
    "src/app/router.ts": "export const router = 1;\n",
    "src/features/alpha/index.ts": 'import { b } from "../beta";\nexport const a = b;\n',
    "src/features/beta/index.ts": 'import { a } from "../alpha";\nexport const b = a;\n',
    "src/features/gamma/index.ts": 'import { shell } from "@/app";\nimport { router } from "../../app/router";\nexport const g = [shell, router];\n',
  });
  try {
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /スライス 'gamma' はアプリ合成層 \(src\/app\) へ依存できません/);
    assert.match(failRes.stderr, /スライス間の循環依存が検出されました \(alpha -> beta -> alpha\)/);

    // Removing app reverse dependency and allowing cycle edge with valid reason should pass + report summary
    fs.writeFileSync(path.join(dir, "src/features/gamma/index.ts"), 'import { a } from "../alpha";\nexport const g = a;\n', "utf8");
    fs.writeFileSync(
      path.join(dir, "src/features/beta/index.ts"),
      'import { a } from "../alpha"; // harness-allow: イベント連携移行中の暫定循環\nexport const b = a;\n',
      "utf8"
    );
    const allowRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(allowRes.status, 0, allowRes.stderr);
    assert.match(allowRes.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
    assert.match(allowRes.stdout, /イベント連携移行中の暫定循環/);

    // Acyclic 3-slice chain (gamma -> alpha -> beta) without allow should pass cleanly
    fs.writeFileSync(path.join(dir, "src/features/beta/index.ts"), "export const b = 1;\n", "utf8");
    const dagRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(dagRes.status, 0, dagRes.stderr);
    assert.doesNotMatch(dagRes.stdout, /harness-allow 検出/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sdd: validates SPEC.md, PRODUCT_SPEC.md, tests, and e2eExemptSlices", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig({ sdd: { e2eExemptSlices: ["calc-core"] } })),
    "docs/PRODUCT_SPEC.md": "# Product\n- ui-slice\n- calc-core\n",
    "src/features/ui-slice/SPEC.md": "# Feature: ui-slice\n- ok\n",
    "src/features/ui-slice/ui.test.ts": "export {};\n",
    "src/features/ui-slice/ui.e2e.ts": "export {};\n",
    "src/features/calc-core/SPEC.md": "# Feature: calc-core\n- pure domain\n",
    "src/features/calc-core/calc.test.ts": "export {};\n",
  });
  try {
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(okRes.status, 0, okRes.stderr);

    // Non-exempt UI slice without e2e must fail
    fs.rmSync(path.join(dir, "src/features/ui-slice/ui.e2e.ts"));
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /src\/features\/ui-slice に実ブラウザE2Eテストがありません/);

    // Parallel-safe SDD: adding a new slice does NOT require editing PRODUCT_SPEC.md
    fs.writeFileSync(path.join(dir, "docs/PRODUCT_SPEC.md"), "# Product\n- cross-cutting rules and author role\n", "utf8");
    fs.writeFileSync(path.join(dir, "src/features/ui-slice/ui.e2e.ts"), "export {};\n", "utf8");
    fs.mkdirSync(path.join(dir, "src/features/auth"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src/features/auth/SPEC.md"), "# Feature: auth\n- login\n", "utf8");
    fs.writeFileSync(path.join(dir, "src/features/auth/auth.test.ts"), "export {};\n", "utf8");
    fs.writeFileSync(path.join(dir, "src/features/auth/auth.e2e.ts"), "export {};\n", "utf8");
    const parallelSafeRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(parallelSafeRes.status, 0, parallelSafeRes.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ui-catalog, e2e-hygiene, and deps stages enforce hygiene and report allows", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig({ deps: { allowPrerelease: ["allowed-pkg"] } })),
    "package.json": JSON.stringify({
      dependencies: { "allowed-pkg": "1.0.0-rc.1", "bad-pkg": "2.0.0-beta.1" },
    }),
    "src/shared/ui/index.ts": 'export * from "./Button";\n',
    "src/shared/ui/Button.tsx": "export const Button = () => null;\n",
    "src/shared/ui/Dialog.tsx": "export const Dialog = () => null;\n",
    "e2e/smoke.e2e.ts": [
      'test.only("bad", () => {});',
      'test.skip("temp", () => {}); // harness-allow: 外部環境制約のため一時スキップ',
      "page.waitForTimeout(500);",
    ].join("\n"),
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=deps,ui-catalog,e2e-hygiene", "--all"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /"bad-pkg": "2\.0\.0-beta\.1" はプレリリース版です/);
    assert.doesNotMatch(res.stderr, /allowed-pkg/);
    assert.match(res.stderr, /共有UI 'src\/shared\/ui\/Dialog\.tsx'/);
    assert.match(res.stderr, /\.only\(\) が残っています/);
    assert.match(res.stderr, /固定時間待機/);
    assert.match(res.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sync-ai-rules: detects uninitialized markers/placeholders and syncs AGENTS.md cleanly", () => {
  const dir = createWorkspace({
    ".ai-rules/00-core-immutable.md": "# Core\n- rule 1\n",
    ".ai-rules/10-project-config.md": "<!-- INIT_REQUIRED -->\n# Config\n- {{STACK}}\n",
    ".ai-rules/20-project-mutable.md": "# Notes\n- note 1\n",
    "docs/PRODUCT_SPEC.md": "# Product\n- overview\n",
    "harness.config.json": JSON.stringify(baseConfig()),
    ".github/workflows/ci.yml": "name: CI\n",
    "README.md": "# My App\n",
    "BOOTSTRAP.md": "# Bootstrap\n",
  });
  try {
    const uninitRes = runNode(SYNC_AI_RULES, dir, ["--check"]);
    assert.equal(uninitRes.status, 1);
    assert.match(uninitRes.stderr, /init marker/);
    assert.match(uninitRes.stderr, /unresolved placeholders/);
    assert.match(uninitRes.stderr, /BOOTSTRAP\.md still exists/);

    // Complete initialization
    fs.writeFileSync(path.join(dir, ".ai-rules/10-project-config.md"), "# Config\n- TypeScript\n", "utf8");
    fs.rmSync(path.join(dir, "BOOTSTRAP.md"));

    const syncRes = runNode(SYNC_AI_RULES, dir);
    assert.equal(syncRes.status, 0, syncRes.stderr);
    assert.ok(fs.existsSync(path.join(dir, "AGENTS.md")));

    const checkRes = runNode(SYNC_AI_RULES, dir, ["--check"]);
    assert.equal(checkRes.status, 0, checkRes.stderr);

    // CRLF line endings in AGENTS.md must report explicit CRLF error and recover on sync
    const lfAgents = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    fs.writeFileSync(path.join(dir, "AGENTS.md"), lfAgents.replace(/\n/g, "\r\n"), "utf8");
    const crlfRes = runNode(SYNC_AI_RULES, dir, ["--check"]);
    assert.equal(crlfRes.status, 1);
    assert.match(crlfRes.stderr, /CRLF line endings \(LF required\)/);
    assert.equal(runNode(SYNC_AI_RULES, dir).status, 0);
    assert.equal(runNode(SYNC_AI_RULES, dir, ["--check"]).status, 0);

    // Exceeding 50-line mutable limit must fail
    const overLines = ["# Notes", ...Array.from({ length: 50 }, (_, i) => `- item ${i + 1}`)].join("\n") + "\n";
    fs.writeFileSync(path.join(dir, ".ai-rules/20-project-mutable.md"), overLines, "utf8");
    const overRes = runNode(SYNC_AI_RULES, dir, ["--check"]);
    assert.equal(overRes.status, 1);
    assert.match(overRes.stderr, /exceeds 50 lines/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-task and verify-full: run steps serially, replace {slice}, handle fallbacks and Fail-Fast", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        verify: {
          task: [
            {
              name: "unit",
              cmd: `${process.execPath} -e "console.log('run-unit:{slice}')"`,
              cmdWhenNoSlice: `${process.execPath} -e "console.log('run-unit:all')"`,
            },
            { name: "optional", cmd: null },
          ],
          full: [
            { name: "first", cmd: `${process.execPath} -e "console.log('step-1')"` },
            { name: "second", cmd: `${process.execPath} -e "process.exit(2)"` },
            { name: "third", cmd: `${process.execPath} -e "console.log('step-3-should-not-run')"` },
          ],
        },
      })
    ),
    "src/features/assumptions/index.ts": "export const a = 1;\n",
  });
  try {
    // Slice-specific execution
    const sliceRes = runNode(VERIFY_TASK, dir, ["assumptions"]);
    assert.equal(sliceRes.status, 0, sliceRes.stderr);
    assert.match(sliceRes.stdout, /run-unit:assumptions/);
    assert.match(sliceRes.stdout, /\[SKIP\] optional/);

    // Fallback when no slice provided
    const fallbackRes = runNode(VERIFY_TASK, dir);
    assert.equal(fallbackRes.status, 0, fallbackRes.stderr);
    assert.match(fallbackRes.stdout, /run-unit:all/);

    // Missing slice rejected
    const missingSliceRes = runNode(VERIFY_TASK, dir, ["nonexistent"]);
    assert.equal(missingSliceRes.status, 1);
    assert.match(missingSliceRes.stderr, /見つかりません/);

    // Invalid slice characters rejected
    const badSliceRes = runNode(VERIFY_TASK, dir, ["a;rm"]);
    assert.equal(badSliceRes.status, 1);
    assert.match(badSliceRes.stderr, /不正なスライス名/);

    // Fail-Fast on verify-full
    const fullFailRes = runNode(VERIFY_FULL, dir);
    assert.equal(fullFailRes.status, 1);
    assert.match(fullFailRes.stdout, /step-1/);
    assert.doesNotMatch(fullFailRes.stdout, /step-3-should-not-run/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-commit: blocks Core Rules edits while allowing Project Configuration edits with notice", () => {
  const repoRoot = path.resolve(SCRIPT_DIR, "..");
  const dir = createWorkspace({
    ".ai-rules/00-core-immutable.md": "# Core\n- rule\n",
    ".ai-rules/10-project-config.md": "# Config\n- stack\n",
    ".ai-rules/20-project-mutable.md": "# Mutable\n- note\n",
    "docs/PRODUCT_SPEC.md": "# Product\n- overview\n",
    "docs/AI_DEV_PLAYBOOK.md": "# Playbook\n",
    "harness.config.json": JSON.stringify(baseConfig()),
    ".github/workflows/ci.yml": "name: CI\n",
    "README.md": "# App\n",
  });
  try {
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".githooks"), { recursive: true });
    for (const name of ["check-harness.mjs", "harness-utils.mjs", "sync-ai-rules.mjs"]) {
      fs.copyFileSync(path.join(SCRIPT_DIR, name), path.join(dir, "scripts", name));
    }
    const hookDst = path.join(dir, ".githooks/pre-commit");
    fs.copyFileSync(path.join(repoRoot, ".githooks/pre-commit"), hookDst);
    fs.chmodSync(hookDst, 0o755);

    const syncInit = runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir);
    assert.equal(syncInit.status, 0, syncInit.stderr);

    const git = (gitArgs, envExtra = {}) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ""}`, ...envExtra },
      });

    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["config", "core.hooksPath", ".githooks"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    // Initial commit after bootstrap should succeed without ALLOW_IMMUTABLE_EDIT
    const initialCommit = git(["commit", "-m", "initial"]);
    assert.equal(initialCommit.status, 0, initialCommit.stderr);

    // 1. Project Configuration and project-specific harness checks should pass with NOTICE
    fs.writeFileSync(path.join(dir, ".ai-rules/10-project-config.md"), "# Config\n- stack updated\n", "utf8");
    fs.mkdirSync(path.join(dir, "scripts/project-checks"), { recursive: true });
    fs.writeFileSync(path.join(dir, "scripts/project-checks/auth-guard.mjs"), "process.exit(0);\n", "utf8");
    assert.equal(runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir).status, 0);
    assert.equal(
      git(["add", ".ai-rules/10-project-config.md", "AGENTS.md", "scripts/project-checks/auth-guard.mjs"]).status,
      0
    );
    const configCommit = git(["commit", "-m", "chore: update project config and custom check"]);
    assert.equal(configCommit.status, 0, configCommit.stderr);
    assert.match(configCommit.stderr, /NOTICE: Project Configuration file\(s\) modified/);
    assert.match(configCommit.stderr, /scripts\/project-checks\/auth-guard\.mjs/);

    // 2. Core Rules change should be blocked
    fs.writeFileSync(path.join(dir, ".ai-rules/00-core-immutable.md"), "# Core\n- tampered\n", "utf8");
    assert.equal(runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir).status, 0);
    assert.equal(git(["add", ".ai-rules/00-core-immutable.md", "AGENTS.md"]).status, 0);
    const coreCommit = git(["commit", "-m", "chore: try core edit"]);
    assert.equal(coreCommit.status, 1);
    assert.match(coreCommit.stderr, /Direct modification of Core Rules \/ harness file\(s\) is blocked/);
    assert.equal(git(["reset", "--hard", "HEAD"]).status, 0);

    // 3. Unstaged PRODUCT_SPEC.md / scripts/project-checks changes must be blocked
    fs.appendFileSync(path.join(dir, "README.md"), "- staged change\n", "utf8");
    assert.equal(git(["add", "README.md"]).status, 0);
    fs.appendFileSync(path.join(dir, "docs/PRODUCT_SPEC.md"), "- unstaged spec\n", "utf8");
    const unstagedSpecCommit = git(["commit", "-m", "docs: partial stage with unstaged spec"]);
    assert.equal(unstagedSpecCommit.status, 1);
    assert.match(unstagedSpecCommit.stderr, /Unstaged changes in .*docs\/PRODUCT_SPEC\.md/);
    assert.equal(git(["checkout", "--", "docs/PRODUCT_SPEC.md"]).status, 0);

    // 4. Other unstaged working-tree changes should warn (not block) during commit
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src/wip.ts"), "export const wip = 1;\n", "utf8");
    const warnCommit = git(["commit", "-m", "docs: update readme with unstaged wip file"]);
    assert.equal(warnCommit.status, 0, warnCommit.stderr);
    assert.match(warnCommit.stderr, /WARNING: Unstaged working-tree changes detected/);
    fs.rmSync(path.join(dir, "src/wip.ts"));

    // 5. Initialized app with ALLOW_IMMUTABLE_EDIT=1 bypasses Core lock only and still runs check-harness
    fs.writeFileSync(path.join(dir, ".ai-rules/00-core-immutable.md"), "# Core\n- intentional human update\n", "utf8");
    assert.equal(git(["add", ".ai-rules/00-core-immutable.md"]).status, 0);
    const bypassDesyncCommit = git(["commit", "-m", "chore: core edit without sync"], {
      ALLOW_IMMUTABLE_EDIT: "1",
    });
    assert.equal(bypassDesyncCommit.status, 1);
    assert.match(bypassDesyncCommit.stderr, /ALLOW_IMMUTABLE_EDIT=1 detected: bypassing Core Rules lock/);
    assert.match(bypassDesyncCommit.stderr, /AGENTS\.md is out of sync/);

    assert.equal(runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir).status, 0);
    assert.equal(git(["add", ".ai-rules/00-core-immutable.md", "AGENTS.md"]).status, 0);
    const bypassSyncedCommit = git(["commit", "-m", "chore: intentional core edit"], {
      ALLOW_IMMUTABLE_EDIT: "1",
    });
    assert.equal(bypassSyncedCommit.status, 0, bypassSyncedCommit.stderr);
    assert.match(bypassSyncedCommit.stderr, /ALLOW_IMMUTABLE_EDIT=1 detected: bypassing Core Rules lock/);

    // 6. Template maintenance mode (BOOTSTRAP.md present) still bypasses all checks with ALLOW_IMMUTABLE_EDIT=1
    fs.writeFileSync(path.join(dir, "BOOTSTRAP.md"), "# Template Bootstrap\n", "utf8");
    assert.equal(git(["add", "BOOTSTRAP.md"]).status, 0);
    const templateBypassCommit = git(["commit", "-m", "chore: template maintenance"], {
      ALLOW_IMMUTABLE_EDIT: "1",
    });
    assert.equal(templateBypassCommit.status, 0, templateBypassCommit.stderr);
    assert.match(templateBypassCommit.stderr, /ALLOW_IMMUTABLE_EDIT=1 detected \(template mode\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-task --changed: detects changed slices, deduplicates shared steps, and escalates to verify:full", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        verify: {
          task: [
            { name: "static", cmd: `${process.execPath} -e "console.log('RUN:static')"` },
            {
              name: "unit",
              cmd: `${process.execPath} -e "console.log('RUN:unit:{slice}')"`,
              cmdWhenNoSlice: `${process.execPath} -e "console.log('RUN:unit:default')"`,
            },
          ],
          full: [{ name: "full-all", cmd: `${process.execPath} -e "console.log('RUN:full-escalated')"` }],
        },
      })
    ),
    "README.md": "# App\n",
    "src/features/alpha/index.ts": "export const a = 1;\n",
    "src/features/beta/index.ts": "export const b = 1;\n",
    "src/features/auth/index.ts": "export const auth = 1;\n",
    "src/shared/ui/Button.tsx": "export const B = () => null;\n",
  });
  try {
    const git = (gitArgs) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "initial"]).status, 0);

    // 1. Docs-only change runs default fallback
    fs.appendFileSync(path.join(dir, "README.md"), "- doc update\n", "utf8");
    const docRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(docRes.status, 0, docRes.stderr);
    assert.match(docRes.stdout, /RUN:unit:default/);

    // 2. Multiple slice changes run non-slice step once and slice step per changed slice
    fs.appendFileSync(path.join(dir, "src/features/alpha/index.ts"), "export const a2 = 2;\n", "utf8");
    fs.appendFileSync(path.join(dir, "src/features/beta/index.ts"), "export const b2 = 2;\n", "utf8");
    const multiRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(multiRes.status, 0, multiRes.stderr);
    assert.equal((multiRes.stdout.match(/^RUN:static$/gm) ?? []).length, 1);
    assert.match(multiRes.stdout, /^RUN:unit:alpha$/m);
    assert.match(multiRes.stdout, /^RUN:unit:beta$/m);

    // 3. Shared UI change escalates automatically to verify:full
    fs.appendFileSync(path.join(dir, "src/shared/ui/Button.tsx"), "// tweak\n", "utf8");
    const sharedRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(sharedRes.status, 0, sharedRes.stderr);
    assert.match(sharedRes.stdout, /verify:full へ昇格/);
    assert.match(sharedRes.stdout, /RUN:full-escalated/);

    // 4. Auth slice change also escalates automatically to verify:full
    assert.equal(git(["checkout", "--", "src/shared/ui/Button.tsx"]).status, 0);
    fs.appendFileSync(path.join(dir, "src/features/auth/index.ts"), "export const auth2 = 2;\n", "utf8");
    const authRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(authRes.status, 0, authRes.stderr);
    assert.match(authRes.stdout, /verify:full へ昇格/);
    assert.match(authRes.stdout, /RUN:full-escalated/);

    // 5. Rejects simultaneous --changed and explicit slice
    const conflictRes = runNode(VERIFY_TASK, dir, ["alpha", "--changed"]);
    assert.equal(conflictRes.status, 1);
    assert.match(conflictRes.stderr, /同時に使用できません/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("custom stage: skips when empty, passes on zero exit, and reports failures from project checks", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify({ ...baseConfig(), customChecks: [] }),
  });
  try {
    const skipRes = runNode(CHECK_HARNESS, dir, ["--only=custom"]);
    assert.equal(skipRes.status, 0, skipRes.stderr);
    assert.match(skipRes.stdout, /\[SKIP\] custom/);

    fs.writeFileSync(
      path.join(dir, "harness.config.json"),
      JSON.stringify({
        ...baseConfig(),
        customChecks: [{ name: "ok-check", cmd: `${process.execPath} -e "process.exit(0)"` }],
      }),
      "utf8"
    );
    const passRes = runNode(CHECK_HARNESS, dir, ["--only=custom"]);
    assert.equal(passRes.status, 0, passRes.stderr);
    assert.match(passRes.stdout, /\[PASS\] custom/);

    fs.writeFileSync(
      path.join(dir, "harness.config.json"),
      JSON.stringify({
        ...baseConfig(),
        customChecks: [
          { name: "fail-check", cmd: `${process.execPath} -e "console.error('missing auth guard'); process.exit(1)"` },
        ],
      }),
      "utf8"
    );
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=custom"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /customCheck 'fail-check' が失敗しました/);
    assert.match(failRes.stderr, /missing auth guard/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e-hygiene: glob strings, regex literals, and templates do not mask violations as comments", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "e2e/globs.e2e.ts": [
      'const first = "**/api/*";',
      'test.only("must-be-caught", () => {});',
      'const second = "*/items";',
      'const re = /foo\\/\\*bar\\*\\//; // comment with test.only("ignored", () => {})',
      'const tpl = `/* not a comment */ ${1 /* real comment */} // also not a comment`;',
      "page.waitForTimeout(100);",
      '/* block comment with test.only("ignored2", () => {}) and page.waitForTimeout(50) */',
    ].join("\n"),
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=e2e-hygiene"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /e2e\/globs\.e2e\.ts:2: \.only\(\) が残っています/);
    assert.match(res.stderr, /e2e\/globs\.e2e\.ts:6: 固定時間待機/);
    assert.doesNotMatch(res.stderr, /:4:/);
    assert.doesNotMatch(res.stderr, /:7:/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ui-catalog: folder export check rejects prefix collisions (Button vs ButtonGroup)", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/shared/ui/index.ts": 'export * from "./ButtonGroup";\n',
    "src/shared/ui/Button/index.ts": "export const Button = () => null;\n",
    "src/shared/ui/ButtonGroup/index.ts": "export const ButtonGroup = () => null;\n",
  });
  try {
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=ui-catalog"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /共有UI 'src\/shared\/ui\/Button'/);

    fs.writeFileSync(
      path.join(dir, "src/shared/ui/index.ts"),
      'export * from "./ButtonGroup";\nexport * from "./Button/index";\n',
      "utf8"
    );
    const passRes = runNode(CHECK_HARNESS, dir, ["--only=ui-catalog"]);
    assert.equal(passRes.status, 0, passRes.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("deps: skips cleanly when manifest is null or non-JSON", () => {
  const dirNull = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig({ deps: { manifest: null } })),
  });
  const dirToml = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig({ deps: { manifest: "pyproject.toml" } })),
    "pyproject.toml": '[project]\nname = "demo"\n',
  });
  try {
    const nullRes = runNode(CHECK_HARNESS, dirNull, ["--only=deps"]);
    assert.equal(nullRes.status, 0, nullRes.stderr);
    assert.match(nullRes.stdout, /\[SKIP\] deps/);

    const tomlRes = runNode(CHECK_HARNESS, dirToml, ["--only=deps"]);
    assert.equal(tomlRes.status, 0, tomlRes.stderr);
    assert.match(tomlRes.stdout, /\[SKIP\] deps.*JSON以外/);
  } finally {
    fs.rmSync(dirNull, { recursive: true, force: true });
    fs.rmSync(dirToml, { recursive: true, force: true });
  }
});

test("verify-task --changed: escalates auth-guard/config/project-checks/fullTriggerPaths without false-positiving author", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        verify: {
          fullTriggerPaths: ["prisma/schema.prisma"],
          task: [
            {
              name: "unit",
              cmd: `${process.execPath} -e "console.log('RUN:unit:{slice}')"`,
              cmdWhenNoSlice: `${process.execPath} -e "console.log('RUN:unit:default')"`,
            },
          ],
          full: [{ name: "full-all", cmd: `${process.execPath} -e "console.log('RUN:full-escalated')"` }],
        },
      })
    ),
    "src/features/author/index.ts": "export const author = 1;\n",
    "src/features/alpha/auth-guard.ts": "export const guard = 1;\n",
    "scripts/project-checks/custom.mjs": "process.exit(0);\n",
    "tsconfig.json": "{}\n",
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "prisma/schema.prisma": "// schema\n",
  });
  try {
    const git = (gitArgs) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "initial"]).status, 0);

    // 1. 'author' slice must NOT falsely match auth escalation
    fs.appendFileSync(path.join(dir, "src/features/author/index.ts"), "export const a2 = 2;\n", "utf8");
    const authorRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(authorRes.status, 0, authorRes.stderr);
    assert.match(authorRes.stdout, /^RUN:unit:author$/m);
    assert.doesNotMatch(authorRes.stdout, /verify:full へ昇格/);
    assert.equal(git(["checkout", "--", "src/features/author/index.ts"]).status, 0);

    // 2. auth-guard, project-checks, tsconfig, lockfile, and fullTriggerPaths must escalate
    const triggers = [
      "src/features/alpha/auth-guard.ts",
      "scripts/project-checks/custom.mjs",
      "tsconfig.json",
      "pnpm-lock.yaml",
      "prisma/schema.prisma",
    ];
    for (const rel of triggers) {
      fs.appendFileSync(path.join(dir, rel), "\n", "utf8");
      const res = runNode(VERIFY_TASK, dir, ["--changed"]);
      assert.equal(res.status, 0, `${rel}: ${res.stderr}`);
      assert.match(res.stdout, /verify:full へ昇格/, `expected escalation for ${rel}`);
      assert.match(res.stdout, /RUN:full-escalated/, `expected full run for ${rel}`);
      assert.equal(git(["checkout", "--", rel]).status, 0);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary: resolves multiple aliases with longest-prefix priority and exact boundary matching", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig(),
      aliasPrefix: "@/",
      aliases: {
        "@/domain/": "src/shared/domain",
        "@features/": "src/features/",
        "@shared": "src/shared",
      },
    }),
    "src/features/alpha/index.ts": "export const ui = 1;\n",
    "src/features/alpha/internal.ts": "export const secret = 1;\n",
    "src/shared/domain/calc.ts": "export const calc = 1;\n",
    "src/shared/ui/Button.tsx": [
      'import { calc } from "@/domain/calc";',
      'import { calc as calc2 } from "@shared/domain/calc";',
      "export const B = () => [calc, calc2];",
    ].join("\n"),
    "src/features/beta/use.ts": [
      'import { ui } from "@features/alpha";',
      'import { secret } from "@features/alpha/internal";',
      'import { ext } from "@shared-other/pkg";',
      'import { B } from "@/shared/ui/Button";',
      "export const v = [ui, secret, ext, B];",
    ].join("\n"),
  });
  try {
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /共有UI .* は共有ドメイン .* へ直接依存できません \(@\/domain\/calc\)/);
    assert.match(failRes.stderr, /共有UI .* は共有ドメイン .* へ直接依存できません \(@shared\/domain\/calc\)/);
    assert.match(failRes.stderr, /別スライス 'alpha' の内部実装 \(@features\/alpha\/internal\)/);
    assert.doesNotMatch(failRes.stderr, /@shared-other\/pkg/);
    assert.doesNotMatch(failRes.stderr, /@\/shared\/ui\/Button/);

    // Removing the violations leaves @features/alpha (Public API), @/shared/ui/Button, and @shared-other/pkg passing
    fs.writeFileSync(path.join(dir, "src/shared/ui/Button.tsx"), "export const B = () => null;\n", "utf8");
    fs.writeFileSync(
      path.join(dir, "src/features/beta/use.ts"),
      [
        'import { ui } from "@features/alpha";',
        'import { ext } from "@shared-other/pkg";',
        'import { B } from "@/shared/ui/Button";',
        "export const v = [ui, ext, B];",
      ].join("\n"),
      "utf8"
    );
    const passRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(passRes.status, 0, passRes.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ui-catalog: rejects dotted-suffix false match and import-only, supports parent catalog paths", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/shared/ui/index.ts": [
      'import { Button } from "./Button";',
      'export * from "./Button.styles";',
      "void Button;",
    ].join("\n"),
    "src/shared/ui/Button.tsx": "export const Button = () => null;\n",
    "src/shared/ui/Button.styles.tsx": "export const buttonClass = 'btn';\n",
  });
  const dirParent = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        uiCatalog: {
          dir: "src/shared/ui/components",
          catalogFile: "src/shared/ui/index.ts",
        },
      })
    ),
    "src/shared/ui/index.ts": [
      'export { Button } from "./components/Button.js";',
      'export * from "./components/Modal";',
    ].join("\n"),
    "src/shared/ui/components/Button.tsx": "export const Button = () => null;\n",
    "src/shared/ui/components/Modal/index.ts": "export const Modal = () => null;\n",
  });
  try {
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=ui-catalog"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /共有UI 'src\/shared\/ui\/Button\.tsx'/);

    fs.writeFileSync(
      path.join(dir, "src/shared/ui/index.ts"),
      'export { Button } from "./Button.js";\nexport * from "./Button.styles";\n',
      "utf8"
    );
    const passRes = runNode(CHECK_HARNESS, dir, ["--only=ui-catalog"]);
    assert.equal(passRes.status, 0, passRes.stderr);

    const parentPassRes = runNode(CHECK_HARNESS, dirParent, ["--only=ui-catalog"]);
    assert.equal(parentPassRes.status, 0, parentPassRes.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dirParent, { recursive: true, force: true });
  }
});

test("sdd: fails explicitly when PRODUCT_SPEC.md is missing or empty", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/features/alpha/SPEC.md": "# Feature: alpha\n- ok\n",
    "src/features/alpha/alpha.test.ts": "export {};\n",
    "src/features/alpha/alpha.e2e.ts": "export {};\n",
  });
  try {
    const missingRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(missingRes.status, 1);
    assert.match(missingRes.stderr, /docs\/PRODUCT_SPEC\.md が存在しません/);

    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(dir, "docs/PRODUCT_SPEC.md"), "   \n\n", "utf8");
    const emptyRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(emptyRes.status, 1);
    assert.match(emptyRes.stderr, /docs\/PRODUCT_SPEC\.md が空です/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-commit: blocks renaming protected Core Rules files even when diff.renames is enabled", () => {
  const repoRoot = path.resolve(SCRIPT_DIR, "..");
  const dir = createWorkspace({
    ".ai-rules/00-core-immutable.md": "# Core\n- rule\n",
    ".ai-rules/10-project-config.md": "# Config\n- stack\n",
    ".ai-rules/20-project-mutable.md": "# Mutable\n- note\n",
    "docs/PRODUCT_SPEC.md": "# Product\n- overview\n",
    "docs/AI_DEV_PLAYBOOK.md": "# Playbook\n",
    "harness.config.json": JSON.stringify(baseConfig()),
    ".github/workflows/ci.yml": "name: CI\n",
    "README.md": "# App\n",
  });
  try {
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".githooks"), { recursive: true });
    for (const name of ["check-harness.mjs", "harness-utils.mjs", "sync-ai-rules.mjs"]) {
      fs.copyFileSync(path.join(SCRIPT_DIR, name), path.join(dir, "scripts", name));
    }
    const hookDst = path.join(dir, ".githooks/pre-commit");
    fs.copyFileSync(path.join(repoRoot, ".githooks/pre-commit"), hookDst);
    fs.chmodSync(hookDst, 0o755);
    assert.equal(runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir).status, 0);

    const git = (gitArgs) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ""}` },
      });

    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["config", "core.hooksPath", ".githooks"]).status, 0);
    assert.equal(git(["config", "diff.renames", "true"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "initial"]).status, 0);

    assert.equal(git(["mv", "docs/AI_DEV_PLAYBOOK.md", "docs/MOVED_PLAYBOOK.md"]).status, 0);
    const renameCommit = git(["commit", "-m", "chore: try rename core file"]);
    assert.equal(renameCommit.status, 1);
    assert.match(renameCommit.stderr, /Direct modification of Core Rules \/ harness file\(s\) is blocked/);
    assert.match(renameCommit.stderr, /docs\/AI_DEV_PLAYBOOK\.md/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-task: skips steps marked skipIfE2eExempt for sdd.e2eExemptSlices", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        sdd: { e2eExemptSlices: ["calc-core"] },
        verify: {
          task: [
            {
              name: "unit",
              cmd: `${process.execPath} -e "console.log('RUN:unit:{slice}')"`,
              cmdWhenNoSlice: `${process.execPath} -e "console.log('RUN:unit:all')"`,
            },
            {
              name: "e2e-slice",
              cmd: `${process.execPath} -e "console.log('RUN:e2e:{slice}')"`,
              cmdWhenNoSlice: null,
              skipIfE2eExempt: true,
            },
            {
              name: "e2e-smoke-opt",
              cmd: `${process.execPath} -e "console.log('RUN:smoke-opt')"`,
              skipIfE2eExempt: true,
            },
            {
              name: "e2e-smoke",
              cmd: `${process.execPath} -e "console.log('RUN:smoke')"`,
            },
          ],
          full: [{ name: "full-all", cmd: `${process.execPath} -e "console.log('RUN:full')"` }],
        },
      })
    ),
    "src/features/calc-core/index.ts": "export const calc = 1;\n",
    "src/features/orders/index.ts": "export const order = 1;\n",
  });
  try {
    const git = (gitArgs) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "initial"]).status, 0);

    // 1. No-slice execution skips cmdWhenNoSlice: null instead of falling back to cmd with {slice}
    const noSliceRes = runNode(VERIFY_TASK, dir);
    assert.equal(noSliceRes.status, 0, noSliceRes.stderr);
    assert.match(noSliceRes.stdout, /^RUN:unit:all$/m);
    assert.match(noSliceRes.stdout, /\[SKIP\] e2e-slice$/m);
    assert.match(noSliceRes.stdout, /^RUN:smoke$/m);

    // 2. Explicit exempt slice skips skipIfE2eExempt steps while still running unit + standard smoke
    const exemptRes = runNode(VERIFY_TASK, dir, ["calc-core"]);
    assert.equal(exemptRes.status, 0, exemptRes.stderr);
    assert.match(exemptRes.stdout, /^RUN:unit:calc-core$/m);
    assert.match(exemptRes.stdout, /\[SKIP\] e2e-slice \(sdd\.e2eExemptSlices\)/);
    assert.match(exemptRes.stdout, /\[SKIP\] e2e-smoke-opt \(sdd\.e2eExemptSlices\)/);
    assert.doesNotMatch(exemptRes.stdout, /RUN:e2e:calc-core/);
    assert.doesNotMatch(exemptRes.stdout, /RUN:smoke-opt/);
    assert.match(exemptRes.stdout, /^RUN:smoke$/m);

    // 3. Mixed --changed (exempt + UI slice) skips only the exempt slice E2E and runs UI slice + smoke-opt
    fs.appendFileSync(path.join(dir, "src/features/calc-core/index.ts"), "export const c2 = 2;\n", "utf8");
    fs.appendFileSync(path.join(dir, "src/features/orders/index.ts"), "export const o2 = 2;\n", "utf8");
    const mixedRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(mixedRes.status, 0, mixedRes.stderr);
    assert.match(mixedRes.stdout, /^RUN:unit:calc-core$/m);
    assert.match(mixedRes.stdout, /^RUN:unit:orders$/m);
    assert.match(mixedRes.stdout, /\[SKIP\] e2e-slice:calc-core \(sdd\.e2eExemptSlices\)/);
    assert.doesNotMatch(mixedRes.stdout, /RUN:e2e:calc-core/);
    assert.match(mixedRes.stdout, /^RUN:e2e:orders$/m);
    assert.match(mixedRes.stdout, /^RUN:smoke-opt$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary: blocks reverse dependencies from standalone sharedUiDir and sharedDomainDir outside sharedDir", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        boundary: {
          sharedDir: "src/shared",
          sharedUiDir: "src/components/ui",
          sharedDomainDir: "src/domain",
        },
      })
    ),
    "src/app/router.ts": "export const router = 1;\n",
    "src/features/alpha/index.ts": "export const alpha = 1;\n",
    "src/components/ui/Card.tsx": 'import { alpha } from "../../features/alpha";\nexport const Card = () => alpha;\n',
    "src/domain/order.ts": 'import { router } from "../app/router";\nexport const order = router;\n',
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /共有領域 \(src\/components\/ui\) はスライス\/アプリ層へ依存できません/);
    assert.match(res.stderr, /共有領域 \(src\/domain\) はスライス\/アプリ層へ依存できません/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary and verify-task: normalize ./ paths, handle non-ASCII git paths, and reject non-directory slice", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig({
        boundary: {
          sliceDir: "./src/features/",
          sharedDir: "./src/shared",
          sharedUiDir: "./src/shared/ui",
          sharedDomainDir: "./src/shared/domain",
          appDir: "./src/app",
        },
        verify: {
          fullTriggerPaths: ["./prisma/schema.prisma"],
          task: [
            {
              name: "unit",
              cmd: `${process.execPath} -e "console.log('RUN:unit:{slice}')"`,
              cmdWhenNoSlice: `${process.execPath} -e "console.log('RUN:unit:default')"`,
            },
          ],
          full: [{ name: "full-all", cmd: `${process.execPath} -e "console.log('RUN:full-escalated')"` }],
        },
      }),
      srcDir: "./src",
    }),
    "src/features/README.md": "# Not a slice directory\n",
    "src/features/alpha/index.ts": "export const a = 1;\n",
    "src/features/alpha/internal.ts": "export const secret = 1;\n",
    "src/features/alpha/メモ.ts": "export const memo = 1;\n",
    "src/features/beta/bad.ts": 'import { secret } from "../alpha/internal";\nexport const b = secret;\n',
    "src/shared/domain/calc.ts": "export const calc = 1;\n",
    "src/shared/ui/Btn.tsx": 'import { calc } from "../domain/calc";\nexport const Btn = () => calc;\n',
    "prisma/schema.prisma": "// schema\n",
  });
  try {
    // 1. Boundary check works even when config paths start with ./
    const boundaryRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(boundaryRes.status, 1);
    assert.match(boundaryRes.stderr, /共有UI .* は共有ドメイン .* へ直接依存できません/);
    assert.match(boundaryRes.stderr, /別スライス 'alpha' の内部実装/);

    // 2. Non-directory file under sliceDir must be rejected as an explicit slice name
    const fileSliceRes = runNode(VERIFY_TASK, dir, ["README.md"]);
    assert.equal(fileSliceRes.status, 1);
    assert.match(fileSliceRes.stderr, /ディレクトリとして見つかりません/);

    // 3. Git diff detects non-ASCII paths and ./ fullTriggerPaths cleanly
    const git = (gitArgs) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "initial"]).status, 0);

    fs.appendFileSync(path.join(dir, "src/features/alpha/メモ.ts"), "export const memo2 = 2;\n", "utf8");
    const nonAsciiRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(nonAsciiRes.status, 0, nonAsciiRes.stderr);
    assert.match(nonAsciiRes.stdout, /^RUN:unit:alpha$/m);
    assert.doesNotMatch(nonAsciiRes.stdout, /verify:full へ昇格/);
    assert.equal(git(["checkout", "--", "src/features/alpha/メモ.ts"]).status, 0);

    fs.appendFileSync(path.join(dir, "prisma/schema.prisma"), "// updated\n", "utf8");
    const triggerRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(triggerRes.status, 0, triggerRes.stderr);
    assert.match(triggerRes.stdout, /verify:full へ昇格/);
    assert.match(triggerRes.stdout, /RUN:full-escalated/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary (Fail-Closed): blocks client -> server.ts / *.server.* leaks and enforces flat sliceDependencies", () => {
  const cfg = baseConfig({
    boundary: {
      serverOnlyDirs: ["src/shared/db"],
      sliceDependencies: {
        checkout: ["cart"],
        cart: [],
      },
    },
  });
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(cfg),
    "src/shared/db/pool.ts": "export const pool = {};\n",
    "src/features/cart/index.ts": "export const CartView = () => null;\n",
    "src/features/cart/server.ts": 'import { pool } from "@/shared/db/pool";\nexport const getCart = () => pool;\n',
    "src/features/cart/repo.server.ts": "export const rawRepo = 1;\n",
    "src/features/checkout/index.ts": 'import { CartView } from "../cart";\nexport const Checkout = () => CartView();\n',
    "src/features/checkout/server.ts": 'import { getCart } from "../cart/server";\nexport const pay = () => getCart();\n',
    // Next.js-style Server Component (no "use client") can legitimately call server.ts
    "src/app/checkout/page.tsx": 'import { pay } from "@/features/checkout/server";\nexport default () => pay();\n',
  });
  try {
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(okRes.status, 0, okRes.stderr);

    // 1. "use client" module importing server.ts or serverOnlyDirs -> FAIL
    fs.writeFileSync(
      path.join(dir, "src/features/checkout/PayButton.tsx"),
      '"use client";\nimport { getCart } from "../cart/server";\nexport const PayButton = () => getCart();\n',
      "utf8"
    );
    // 2. *.client.ts importing *.server.ts -> FAIL
    fs.writeFileSync(
      path.join(dir, "src/features/cart/sync.client.ts"),
      'import { rawRepo } from "./repo.server";\nexport const s = rawRepo;\n',
      "utf8"
    );
    // 3. Slice client barrel (index.ts) re-exporting ./server -> FAIL
    fs.writeFileSync(
      path.join(dir, "src/features/cart/index.ts"),
      'export const CartView = () => null;\nexport * from "./server";\n',
      "utf8"
    );
    // 4. Undeclared flat slice dependency (cart -> checkout when cart: []) -> FAIL
    fs.writeFileSync(
      path.join(dir, "src/features/cart/upsell.ts"),
      'import { Checkout } from "../checkout";\nexport const u = Checkout;\n',
      "utf8"
    );

    const failRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /"use client" モジュール .* からサーバー専用モジュール \(\.\.\/cart\/server\) を参照できません/);
    assert.match(failRes.stderr, /クライアント専用ファイル .* からサーバー専用モジュール \(\.\/repo\.server\) を参照できません/);
    assert.match(failRes.stderr, /クライアント公開口 \(src\/features\/cart\/index\.ts\) からサーバー専用モジュール \(\.\/server\) を参照できません/);
    assert.match(failRes.stderr, /スライス 'cart' -> 'checkout' の依存が boundary\.sliceDependencies に宣言されていません/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("test-hygiene: blocks .only, unallowed .skip/.todo, and internal mock-escape while auditing external boundary stubs", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/features/pay/pay.integration.test.ts": [
      'import { test, vi } from "vitest";',
      "// harness-allow: 外部決済API Stripe SDKの通信境界スタブ",
      'vi.mock("stripe", () => ({ default: class {} }));',
      'test("commits payment row to real test DB", async () => {});',
    ].join("\n"),
  });
  try {
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=test-hygiene"]);
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.match(okRes.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
    assert.match(okRes.stdout, /外部決済API Stripe SDKの通信境界スタブ/);

    fs.writeFileSync(
      path.join(dir, "src/features/pay/bad.test.ts"),
      [
        'import { test, vi } from "vitest";',
        'vi.mock("@/shared/db", () => ({}));',
        'test.only("focused", () => {});',
        'test.todo("unimplemented");',
      ].join("\n"),
      "utf8"
    );
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=test-hygiene"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /モジュールモック（vi\.mock \/ jest\.mock 等）が検出されました/);
    assert.match(failRes.stderr, /\.only\(\) が残っています/);
    assert.match(failRes.stderr, /\.skip\(\) \/ \.skipIf\(\) \/ \.fixme\(\) \/ \.todo\(\) が含まれています/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("trace stage: skips by default, enforces 1-to-1 SPEC.md AC-* <-> slice test coverage, and rejects orphans/skips", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "docs/PRODUCT_SPEC.md": "# Product\n- Cross-cutting tenant rule\n",
    "src/features/invoice/SPEC.md": [
      "# Feature: Invoice",
      "## 受け入れ基準",
      "- [ ] AC-01: Draft invoice can be issued in DB",
      "- [ ] AC-02: Issued invoice renders total",
    ].join("\n"),
    "src/features/invoice/invoice.test.ts": 'test("AC-01 issues draft invoice in real DB", () => {});\n',
    "src/features/invoice/invoice.e2e.ts": 'test("AC-02 shows total", async () => {});\n',
  });
  try {
    // 1. Default config skips trace cleanly
    const skipRes = runNode(CHECK_HARNESS, dir, ["--only=trace"]);
    assert.equal(skipRes.status, 0, skipRes.stderr);
    assert.match(skipRes.stdout, /\[SKIP\] trace:/);

    // 2. Enable trace -> valid bidirectional AC-* trace passes
    fs.writeFileSync(
      path.join(dir, "harness.config.json"),
      JSON.stringify({ ...baseConfig(), trace: { enabled: true } }),
      "utf8"
    );
    const passRes = runNode(CHECK_HARNESS, dir, ["--only=trace"]);
    assert.equal(passRes.status, 0, passRes.stderr);

    // 3. Uncovered AC, orphan AC-99, and skipped AC test must all fail
    fs.writeFileSync(
      path.join(dir, "src/features/invoice/invoice.test.ts"),
      ['test.skip("AC-01 skipped oracle", () => {});', 'test("AC-99 orphan ref", () => {});'].join("\n"),
      "utf8"
    );
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=trace"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /AC-01.*skip \/ \.todo \/ \.fixme は使用できません/);
    assert.match(failRes.stderr, /受け入れ基準 'AC-01' を検証するテストがありません/);
    assert.match(failRes.stderr, /存在しない受け入れ基準 ID 'AC-99'/);

    // 4. SPEC.md without any AC-* IDs fails vacuous check
    fs.writeFileSync(path.join(dir, "src/features/invoice/SPEC.md"), "# Feature: Invoice\n- plain bullet\n", "utf8");
    fs.writeFileSync(path.join(dir, "src/features/invoice/invoice.test.ts"), 'test("ok", () => {});\n', "utf8");
    const noAcRes = runNode(CHECK_HARNESS, dir, ["--only=trace"]);
    assert.equal(noAcRes.status, 1);
    assert.match(noAcRes.stderr, /受け入れ基準 ID（例: AC-01）が定義されていません/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-task --review-surface, DB auto-escalation, and reverse-dependency slice propagation work end-to-end", () => {
  const dir = createWorkspace({
    "docs/PRODUCT_SPEC.md": "# Product\n- Why & invariants\n",
    "README.md": "# App\n",
    "harness.config.json": JSON.stringify(baseConfig()),
    "prisma/migrations/0001_init/migration.sql": "CREATE TABLE t (id INT);\n",
    "src/features/pay/SPEC.md": "# pay\n- [ ] AC-01: ok\n",
    "src/features/pay/index.ts": "export const Pay = () => null;\n",
    "src/features/pay/server.ts": "export const runPay = () => true;\n",
    "src/features/pay/internal.ts": "export const calc = 1;\n",
    "src/features/pay/pay.test.ts": 'test("AC-01", () => {});\n',
    "src/features/receipt/SPEC.md": "# receipt\n- [ ] AC-01: receipt\n",
    "src/features/receipt/index.ts": 'import { Pay } from "@/features/pay";\nexport const Receipt = () => Pay();\n',
    "src/features/receipt/receipt.test.ts": 'test("AC-01", () => {});\n',
  });

  try {
    // 1. verify-task --review-surface separates human review surface (including spec-less existing test edits) from internal code
    const git = (gitArgs) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "init"]).status, 0);

    fs.appendFileSync(path.join(dir, "src/features/pay/SPEC.md"), "- [ ] AC-02: retry safe\n", "utf8");
    fs.appendFileSync(path.join(dir, "src/features/pay/server.ts"), "export const v2 = 1;\n", "utf8");
    fs.appendFileSync(path.join(dir, "prisma/migrations/0001_init/migration.sql"), "-- idx\n", "utf8");
    fs.appendFileSync(path.join(dir, "src/features/pay/internal.ts"), "export const calc2 = 2;\n", "utf8");
    // Synced test edit (pay/SPEC.md also changed -> machine-verified)
    fs.appendFileSync(path.join(dir, "src/features/pay/pay.test.ts"), "// test2\n", "utf8");
    // Unexplained existing test edit (receipt/SPEC.md NOT changed -> surfaced as oracle drift warning!)
    fs.appendFileSync(path.join(dir, "src/features/receipt/receipt.test.ts"), "// weakened?\n", "utf8");

    const summaryFile = path.join(dir, ".step-summary.md");
    const surfaceRes = spawnSync(
      process.execPath,
      [VERIFY_TASK, `--root=${dir}`, "--review-surface", "--github-summary"],
      {
        encoding: "utf8",
        env: { ...process.env, HARNESS_ROOT: dir, GITHUB_STEP_SUMMARY: summaryFile },
      }
    );
    assert.equal(surfaceRes.status, 0, surfaceRes.stderr);
    assert.match(surfaceRes.stdout, /仕様・Why \(1\): src\/features\/pay\/SPEC\.md/);
    assert.match(
      surfaceRes.stdout,
      /公開契約・DB変更 \(2\): prisma\/migrations\/0001_init\/migration\.sql, src\/features\/pay\/server\.ts/
    );
    assert.match(surfaceRes.stdout, /認可・設定・ガード \(0\): なし/);
    assert.match(surfaceRes.stdout, /仕様未変更の既存テスト変更 \(1\): \[要確認\] src\/features\/receipt\/receipt\.test\.ts/);
    assert.match(surfaceRes.stdout, /スライス内部実装・新規\/同期テスト: 2 ファイル/);
    assert.match(surfaceRes.stdout, /::warning file=src\/features\/receipt\/receipt\.test\.ts::/);
    const mdSummary = fs.readFileSync(summaryFile, "utf8");
    assert.match(mdSummary, /### Human Review Surface/);
    assert.match(mdSummary, /- `src\/features\/receipt\/receipt\.test\.ts`/);
    fs.rmSync(summaryFile);

    // 3. DB migration SQL edit automatically escalates verify-task --changed to verify:full
    const dbEscalateRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(dbEscalateRes.status, 0, dbEscalateRes.stderr);
    assert.match(dbEscalateRes.stdout, /verify:full へ昇格/);
    assert.match(dbEscalateRes.stdout, /prisma\/migrations\/0001_init\/migration\.sql/);

    // 4. Reverse-dependency propagation: editing 'pay' without full-triggers automatically runs dependent slice 'receipt' too
    assert.equal(git(["checkout", "--", "."]).status, 0);
    fs.appendFileSync(path.join(dir, "src/features/pay/internal.ts"), "export const calc3 = 3;\n", "utf8");
    const propRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(propRes.status, 0, propRes.stderr);
    assert.match(propRes.stdout, /依存元波及: receipt/);
    assert.match(propRes.stdout, /unit:pay/);
    assert.match(propRes.stdout, /unit:receipt/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("migration-safety: skips when no SQL, blocks destructive DDL & non-default NOT NULL ADD COLUMN, and audits allows", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
  });
  try {
    // 1. Skips cleanly when no SQL migration exists
    const skipRes = runNode(CHECK_HARNESS, dir, ["--only=migration-safety"]);
    assert.equal(skipRes.status, 0, skipRes.stderr);
    assert.match(skipRes.stdout, /\[SKIP\] migration-safety:/);

    // 2. Additive SQL, comments, string literals, and allowed destructive phase pass cleanly
    const migFile = path.join(dir, "prisma/migrations/0002_update/migration.sql");
    fs.mkdirSync(path.dirname(migFile), { recursive: true });
    fs.writeFileSync(
      migFile,
      [
        "-- DROP TABLE old_comments_do_not_trigger;",
        "CREATE TABLE invoices (id TEXT PRIMARY KEY, amount INT NOT NULL);",
        "INSERT INTO audit_log (note) VALUES ('DROP TABLE users; TRUNCATE invoices;');",
        "ALTER TABLE invoices ADD COLUMN currency TEXT NOT NULL DEFAULT 'JPY';",
        "ALTER TABLE invoices ADD COLUMN tax_rate NUMERIC(5, 2) DEFAULT 0.10 NOT NULL;",
        "-- harness-allow: 参照削除リリース完了後の旧カラム削除フェーズ2",
        "ALTER TABLE invoices DROP COLUMN legacy_flag;",
      ].join("\n"),
      "utf8"
    );
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=migration-safety"]);
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.match(okRes.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
    assert.match(okRes.stdout, /旧カラム削除フェーズ2/);

    // 3. Unapproved DROP TABLE, DROP COLUMN, TRUNCATE, and ADD COLUMN ... NOT NULL without DEFAULT fail
    fs.writeFileSync(
      migFile,
      [
        "ALTER TABLE invoices\n  ADD COLUMN tenant_id TEXT NOT NULL;",
        "ALTER TABLE invoices DROP COLUMN amount;",
        "TRUNCATE TABLE invoices;",
        "DROP TABLE invoices;",
      ].join("\n"),
      "utf8"
    );
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=migration-safety"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /後方互換性のない NOT NULL カラム追加（DEFAULT 未指定）/);
    assert.match(failRes.stderr, /破壊的DDL \(DROP COLUMN\)/);
    assert.match(failRes.stderr, /データ全削除DDL \(TRUNCATE\)/);
    assert.match(failRes.stderr, /破壊的DDL \(DROP TABLE\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("template integrity: harness.config.json, pre-commit syntax, and Core Rules protection lists stay in sync", () => {
  const repoRoot = path.resolve(SCRIPT_DIR, "..");

  // 1. Real harness.config.json must be valid JSON with expected structure
  const rawConfig = fs.readFileSync(path.join(repoRoot, "harness.config.json"), "utf8");
  const parsedConfig = JSON.parse(rawConfig);
  assert.ok(Array.isArray(parsedConfig.verify?.task) && parsedConfig.verify.task.length > 0);
  assert.ok(Array.isArray(parsedConfig.verify?.full) && parsedConfig.verify.full.length > 0);
  const e2eSliceStep = parsedConfig.verify.task.find((s) => s && typeof s === "object" && s.name === "e2e-slice");
  assert.equal(e2eSliceStep?.skipIfE2eExempt, true);
  const bootstrapExists = fs.existsSync(path.join(repoRoot, "BOOTSTRAP.md"));
  assert.equal(Boolean(parsedConfig._initRequired), bootstrapExists);
  if (bootstrapExists) {
    assert.equal("requireSliceInProductSpec" in (parsedConfig.sdd ?? {}), false);
    assert.equal("trace" in parsedConfig, false);
    assert.equal("testHygiene" in parsedConfig, false);
    assert.equal("contexts" in parsedConfig, false);
    assert.equal("contextBudget" in parsedConfig, false);
  }
  const coreRulesText = fs.readFileSync(path.join(repoRoot, ".ai-rules/00-core-immutable.md"), "utf8");
  assert.doesNotMatch(coreRulesText, /MODULE:/, "00-core-immutable.md must not contain conditional MODULE tags");

  // 2. .githooks/pre-commit must pass POSIX shell syntax check
  const hookPath = path.join(repoRoot, ".githooks/pre-commit");
  const shCheck = spawnSync("sh", ["-n", hookPath], { encoding: "utf8" });
  assert.equal(shCheck.status, 0, shCheck.stderr);

  // 3. Core Rules and Project Config lists must stay in sync across docs, pre-commit, and ci.yml
  const extractPipeCase = (filePath, firstEntryPattern) => {
    const text = fs.readFileSync(filePath, "utf8");
    const re = new RegExp(`^\\s*(${firstEntryPattern}(?:\\|[^\\s)]+)+)\\)\\s*$`, "m");
    const m = text.match(re);
    assert.ok(m, `Could not find case list starting with ${firstEntryPattern} in ${filePath}`);
    return m[1].split("|").sort();
  };
  const extractBackticksOnLine = (filePath, markerRe, exclude = []) => {
    const line = fs
      .readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .find((l) => markerRe.test(l));
    assert.ok(line, `Could not find line matching ${markerRe} in ${filePath}`);
    const excludeSet = new Set(exclude);
    return [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((p) => !excludeSet.has(p)).sort();
  };

  const ciPath = path.join(repoRoot, ".github/workflows/ci.yml");
  const preCommitList = extractPipeCase(hookPath, "\\.ai-rules/00-core-immutable\\.md");
  const ciList = extractPipeCase(ciPath, "\\.ai-rules/00-core-immutable\\.md");
  const preCommitConfigList = extractPipeCase(hookPath, "\\.ai-rules/10-project-config\\.md");
  const ciConfigList = extractPipeCase(ciPath, "\\.ai-rules/10-project-config\\.md");
  const coreDocList = extractBackticksOnLine(
    path.join(repoRoot, ".ai-rules/00-core-immutable.md"),
    /対象:.*\.ai-rules\/00-core-immutable\.md/,
    ["AGENTS.md"]
  );

  assert.deepEqual(ciList, preCommitList, "ci.yml Core Rules list must match .githooks/pre-commit");
  assert.deepEqual(ciConfigList, preCommitConfigList, "ci.yml Project Config list must match .githooks/pre-commit");
  assert.deepEqual(coreDocList, preCommitList, "00-core-immutable.md Core Rules list must match .githooks/pre-commit");

  if (bootstrapExists) {
    const bootstrapList = extractBackticksOnLine(
      path.join(repoRoot, "BOOTSTRAP.md"),
      /編集禁止（Core Rules）:/
    );
    assert.deepEqual(bootstrapList, preCommitList, "BOOTSTRAP.md Core Rules list must match .githooks/pre-commit");

    assert.ok(fs.existsSync(path.join(repoRoot, "LICENSE")), "LICENSE must exist in template repository");
    const codeownersPath = path.join(repoRoot, ".github/CODEOWNERS");
    assert.ok(fs.existsSync(codeownersPath), ".github/CODEOWNERS template must exist in template repository");
    const codeownersText = fs.readFileSync(codeownersPath, "utf8");
    for (const protectedPath of [...preCommitList, ".github/workflows/ci.yml", ".github/CODEOWNERS"]) {
      const escaped = protectedPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      assert.match(
        codeownersText,
        new RegExp(`^#?\\s*/${escaped}\\s+\\S+`, "m"),
        `.github/CODEOWNERS must include entry for /${protectedPath}`
      );
    }
  }
});

test("config validation: rejects unknown keys and wrong types fail-closed", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig({
        boundary: {
          serverOnlyDir: ["src/shared/db"], // typo: should be serverOnlyDirs
        },
      }),
      unknownTopKey: true,
    }),
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /未知のキー 'unknownTopKey'/);
    assert.match(res.stderr, /'boundary' に未知のキー 'serverOnlyDir'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("boundary: allows import type from server modules, blocks value import, and deduplicates harness-allow", () => {
  const cfg = baseConfig({
    boundary: {
      serverOnlyDirs: ["src/shared/db"],
      sliceDependencies: {
        alpha: [],
        beta: ["alpha"],
      },
    },
  });
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(cfg),
    "src/features/alpha/index.ts": "export const A = 1;\n",
    "src/features/alpha/server.ts": "export type AlphaDto = { id: string };\nexport const runAlpha = () => 1;\n",
    "src/features/beta/index.ts": 'import { A } from "../alpha";\nexport const B = A;\n',
    "src/features/beta/View.client.tsx":
      'import type { AlphaDto } from "../alpha/server";\nexport const render = (d: AlphaDto) => d.id;\n',
  });
  try {
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(okRes.status, 0, okRes.stderr);

    // Dual-violation edge (undeclared sliceDependencies + circular) with harness-allow must only count once
    fs.writeFileSync(
      path.join(dir, "src/features/alpha/index.ts"),
      'import { B } from "../beta"; // harness-allow: 移行期間中の暫定相互参照\nexport const A = B;\n',
      "utf8"
    );
    const dedupRes = runNode(CHECK_HARNESS, dir, ["--only=boundary"]);
    assert.equal(dedupRes.status, 0, dedupRes.stderr);
    assert.match(dedupRes.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("test-hygiene: detects test.skipIf()", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "src/features/pay/skipif.test.ts": 'test.skipIf(process.env.CI)("flaky", () => {});\n',
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=test-hygiene"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /\.skipIf\(\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-task: preserves reverse-dep propagation across URL/glob strings and counts only code/SQL harness-allow", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "docs/NOTES.md": "# Notes\n",
    "src/features/pay/index.ts": "export const Pay = () => 1;\n",
    "src/features/receipt/index.ts": [
      'const pattern = "**/api/*";',
      'const url = "https://example.com/path";',
      'import { Pay } from "@/features/pay";',
      'const tail = "*/end";',
      "export const Receipt = () => [pattern, url, tail, Pay()];",
    ].join("\n"),
  });
  try {
    const git = (gitArgs) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "init"]).status, 0);

    // 1. Reverse-dependency propagation must work even when receipt/index.ts has glob and URL strings
    fs.appendFileSync(path.join(dir, "src/features/pay/index.ts"), "export const Pay2 = () => 2;\n", "utf8");
    const propRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(propRes.status, 0, propRes.stderr);
    assert.match(propRes.stdout, /依存元波及: receipt/);

    // 2. GitHub summary harness-allow count ignores Markdown docs and counts only code/SQL comment directives
    fs.appendFileSync(path.join(dir, "docs/NOTES.md"), "- mention harness-allow: in docs\n", "utf8");
    fs.appendFileSync(
      path.join(dir, "src/features/pay/index.ts"),
      "// harness-allow: 実コード側の明示例外テスト\n",
      "utf8"
    );
    const summaryFile = path.join(dir, ".step-summary.md");
    const sumRes = spawnSync(
      process.execPath,
      [VERIFY_TASK, `--root=${dir}`, "--review-surface", "--github-summary"],
      {
        encoding: "utf8",
        env: { ...process.env, HARNESS_ROOT: dir, GITHUB_STEP_SUMMARY: summaryFile },
      }
    );
    assert.equal(sumRes.status, 0, sumRes.stderr);
    const md = fs.readFileSync(summaryFile, "utf8");
    assert.match(md, /New `harness-allow` lines: 1\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
