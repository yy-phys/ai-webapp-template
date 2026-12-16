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

/** @param {Record<string, string>} files */
function createWorkspace(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-webapp-harness-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return dir;
}

/** @param {string} scriptPath @param {string} rootDir @param {string[]} extraArgs */
function runNode(scriptPath, rootDir, extraArgs = []) {
  return spawnSync(process.execPath, [scriptPath, `--root=${rootDir}`, ...extraArgs], {
    encoding: "utf8",
    env: { ...process.env, HARNESS_ROOT: rootDir },
  });
}

function baseConfig(overrides = {}) {
  return {
    boundary: {
      sliceDir: "src/features",
      publicApiFiles: ["index.ts", "server.ts"],
      sharedDir: "src/shared",
      sharedUiDir: "src/shared/ui",
      sharedDomainDir: "src/shared/domain",
      appDir: "src/app",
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
    e2eHygiene: {
      dirs: ["src/features", "e2e"],
      fileRegex: "\\.e2e\\.(ts|tsx|js|jsx)$",
      ...(overrides.e2eHygiene ?? {}),
    },
    customChecks: overrides.customChecks ?? [],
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

test("config validation: rejects unknown keys and wrong types fail-closed", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig({
        boundary: {
          sliceDir: "src/features",
          unknownBoundaryKey: true,
        },
      }),
      unknownTopKey: true,
    }),
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /未知のキー 'unknownTopKey'/);
    assert.match(res.stderr, /'boundary' に未知のキー 'unknownBoundaryKey'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sdd: validates SPEC.md, PRODUCT_SPEC.md, multi-language tests, e2eExemptSlices, and skips when empty", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        sdd: {
          unitTestRegex: "_test\\.rs$",
          e2eTestRegex: "\\.e2e\\.ts$",
          e2eExemptSlices: ["calc-core"],
        },
      })
    ),
    "docs/PRODUCT_SPEC.md": "# Product\n- Cross-cutting invariants\n",
    "src/features/tasks/SPEC.md": "# Feature: tasks\n- ok\n",
    "src/features/tasks/tasks_test.rs": "#[test]\nfn it_works() {}\n",
    "src/features/tasks/tasks.e2e.ts": 'test("ok", async () => {});\n',
    "src/features/calc-core/SPEC.md": "# Feature: calc-core\n- pure domain\n",
    "src/features/calc-core/calc_test.rs": "#[test]\nfn pure() {}\n",
  });
  try {
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(okRes.status, 0, okRes.stderr);

    // Non-exempt slice without E2E fails
    fs.rmSync(path.join(dir, "src/features/tasks/tasks.e2e.ts"));
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /src\/features\/tasks に実ブラウザE2Eテストがありません/);

    // Missing PRODUCT_SPEC.md fails explicitly
    fs.rmSync(path.join(dir, "docs/PRODUCT_SPEC.md"));
    const missingSpecRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(missingSpecRes.status, 1);
    assert.match(missingSpecRes.stderr, /docs\/PRODUCT_SPEC\.md が存在しません/);

    // Empty sliceDir with valid PRODUCT_SPEC.md reports [SKIP] (no false green)
    fs.writeFileSync(path.join(dir, "docs/PRODUCT_SPEC.md"), "# Product\n- ok\n", "utf8");
    fs.rmSync(path.join(dir, "src/features/tasks"), { recursive: true, force: true });
    fs.rmSync(path.join(dir, "src/features/calc-core"), { recursive: true, force: true });
    const emptySkipRes = runNode(CHECK_HARNESS, dir, ["--only=sdd"]);
    assert.equal(emptySkipRes.status, 0, emptySkipRes.stderr);
    assert.match(emptySkipRes.stdout, /\[SKIP\] sdd:/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("trace stage: supports JS/TS and Rust tests, rejects orphans and skipped/ignored AC tests", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig({
        sdd: { unitTestRegex: "_test\\.rs$", e2eTestRegex: "\\.e2e\\.ts$" },
      }),
      trace: { enabled: true },
    }),
    "docs/PRODUCT_SPEC.md": "# Product\n- Cross-cutting rule\n",
    "src/features/tasks/SPEC.md": [
      "# Feature: Tasks",
      "- [ ] AC-01: Create task in SQLite",
      "- [ ] AC-02: Render task in browser",
    ].join("\n"),
    "src/features/tasks/tasks_test.rs": [
      "// AC-01",
      "#[tokio::test]",
      "async fn creates_task() {}",
    ].join("\n"),
    "src/features/tasks/tasks.e2e.ts": 'test("AC-02 renders task", async () => {});\n',
  });
  try {
    const passRes = runNode(CHECK_HARNESS, dir, ["--only=trace"]);
    assert.equal(passRes.status, 0, passRes.stderr);

    // Rust #[ignore] on AC-01 and orphan AC-99 must fail
    fs.writeFileSync(
      path.join(dir, "src/features/tasks/tasks_test.rs"),
      [
        "// AC-01",
        "#[ignore]",
        "#[tokio::test]",
        "async fn creates_task() {}",
        "// AC-99",
        "#[test]",
        "fn orphan() {}",
      ].join("\n"),
      "utf8"
    );
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=trace"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /AC-01.*スキップ\/無効化できません/);
    assert.match(failRes.stderr, /受け入れ基準 'AC-01' を検証するテストがありません/);
    assert.match(failRes.stderr, /存在しない受け入れ基準 ID 'AC-99'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("e2e-hygiene: enforces .only/.skip/.skipIf/waitForTimeout, respects comments/globs, and reports allows", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
    "e2e/globs.e2e.ts": [
      'const first = "**/api/*";',
      'test.only("must-be-caught", () => {});',
      'test.skipIf(process.env.CI)("skip-if", () => {});',
      'test.skip("temp", () => {}); // harness-allow: 外部環境制約のため一時スキップ',
      'const second = "*/items";',
      "page.waitForTimeout(100);",
      '/* block comment with test.only("ignored") and page.waitForTimeout(50) */',
    ].join("\n"),
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=e2e-hygiene", "--all"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /e2e\/globs\.e2e\.ts:2: \.only\(\) が残っています/);
    assert.match(res.stderr, /e2e\/globs\.e2e\.ts:3: \.skip\(\) \/ \.skipIf\(\) \/ \.fixme\(\)/);
    assert.match(res.stderr, /e2e\/globs\.e2e\.ts:6: 固定時間待機/);
    assert.doesNotMatch(res.stderr, /:7:/);
    assert.match(res.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("migration-safety: skips when no SQL, blocks destructive DDL & non-default NOT NULL ADD COLUMN, and audits allows", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig()),
  });
  try {
    const skipRes = runNode(CHECK_HARNESS, dir, ["--only=migration-safety"]);
    assert.equal(skipRes.status, 0, skipRes.stderr);
    assert.match(skipRes.stdout, /\[SKIP\] migration-safety:/);

    const migFile = path.join(dir, "migrations/0002_update.sql");
    fs.mkdirSync(path.dirname(migFile), { recursive: true });
    fs.writeFileSync(
      migFile,
      [
        "-- DROP TABLE old_comments_do_not_trigger;",
        "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL);",
        "INSERT INTO audit_log (note) VALUES ('DROP TABLE users; TRUNCATE tasks;');",
        "ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'todo';",
        "-- harness-allow: 参照削除リリース完了後の旧カラム削除フェーズ2",
        "ALTER TABLE tasks DROP COLUMN legacy_flag;",
      ].join("\n"),
      "utf8"
    );
    const okRes = runNode(CHECK_HARNESS, dir, ["--only=migration-safety"]);
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.match(okRes.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);

    fs.writeFileSync(
      migFile,
      [
        "ALTER TABLE tasks\n  ADD COLUMN tenant_id TEXT NOT NULL;",
        "ALTER TABLE tasks DROP COLUMN title;",
        "TRUNCATE TABLE tasks;",
        "DROP TABLE tasks;",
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

test("custom stage: skips when empty, passes on zero exit, and reports failures from project checks", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(baseConfig({ customChecks: [] })),
  });
  try {
    const skipRes = runNode(CHECK_HARNESS, dir, ["--only=custom"]);
    assert.equal(skipRes.status, 0, skipRes.stderr);
    assert.match(skipRes.stdout, /\[SKIP\] custom/);

    fs.writeFileSync(
      path.join(dir, "harness.config.json"),
      JSON.stringify(
        baseConfig({
          customChecks: [{ name: "fail-check", cmd: `${process.execPath} -e "console.error('raw button'); process.exit(1)"` }],
        })
      ),
      "utf8"
    );
    const failRes = runNode(CHECK_HARNESS, dir, ["--only=custom"]);
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /customCheck 'fail-check' が失敗しました/);
    assert.match(failRes.stderr, /raw button/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sync-ai-rules: detects uninitialized markers/placeholders, CRLF, and 50-line mutable limit", () => {
  const dir = createWorkspace({
    ".ai-rules/00-core-immutable.md": "# Core\n- rule 1\n",
    ".ai-rules/10-project-config.md": "<!-- INIT_REQUIRED -->\n# Config\n- {{STACK}}\n",
    ".ai-rules/20-project-mutable.md": "# Notes\n- note 1\n",
    "docs/PRODUCT_SPEC.md": "# Product\n- overview\n",
    "DESIGN.md": "# Design\n- minimal\n",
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

    fs.writeFileSync(path.join(dir, ".ai-rules/10-project-config.md"), "# Config\n- Rust + HTMX\n", "utf8");
    fs.rmSync(path.join(dir, "BOOTSTRAP.md"));

    assert.equal(runNode(SYNC_AI_RULES, dir).status, 0);
    assert.equal(runNode(SYNC_AI_RULES, dir, ["--check"]).status, 0);

    const lfAgents = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    fs.writeFileSync(path.join(dir, "AGENTS.md"), lfAgents.replace(/\n/g, "\r\n"), "utf8");
    const crlfRes = runNode(SYNC_AI_RULES, dir, ["--check"]);
    assert.equal(crlfRes.status, 1);
    assert.match(crlfRes.stderr, /CRLF line endings \(LF required\)/);
    assert.equal(runNode(SYNC_AI_RULES, dir).status, 0);

    const overLines = ["# Notes", ...Array.from({ length: 50 }, (_, i) => `- item ${i + 1}`)].join("\n") + "\n";
    fs.writeFileSync(path.join(dir, ".ai-rules/20-project-mutable.md"), overLines, "utf8");
    const overRes = runNode(SYNC_AI_RULES, dir, ["--check"]);
    assert.equal(overRes.status, 1);
    assert.match(overRes.stderr, /exceeds 50 lines/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-task & verify-full: serial execution, {slice}, skipIfE2eExempt, --changed escalation (multi-lang), and Review Surface", () => {
  const dir = createWorkspace({
    "docs/PRODUCT_SPEC.md": "# Product\n- Why & invariants\n",
    "docs/NOTES.md": "# Notes\n",
    "README.md": "# App\n",
    "Cargo.toml": '[package]\nname = "app"\n',
    "harness.config.json": JSON.stringify(
      baseConfig({
        boundary: { publicApiFiles: ["mod.rs"] },
        sdd: {
          unitTestRegex: "_test\\.rs$",
          e2eTestRegex: "\\.e2e\\.ts$",
          e2eExemptSlices: ["calc-core"],
        },
        verify: {
          fullTriggerPaths: ["templates/ui"],
          task: [
            { name: "static", cmd: `${process.execPath} -e "console.log('RUN:static')"` },
            {
              name: "unit",
              cmd: `${process.execPath} -e "console.log('RUN:unit:{slice}')"`,
              cmdWhenNoSlice: `${process.execPath} -e "console.log('RUN:unit:default')"`,
            },
            {
              name: "e2e-slice",
              cmd: `${process.execPath} -e "console.log('RUN:e2e:{slice}')"`,
              cmdWhenNoSlice: null,
              skipIfE2eExempt: true,
            },
          ],
          full: [
            { name: "full-1", cmd: `${process.execPath} -e "console.log('RUN:full-escalated')"` },
          ],
        },
      })
    ),
    "migrations/0001_init.sql": "CREATE TABLE t (id INT);\n",
    "templates/ui/controls.html": "<button></button>\n",
    "src/features/tasks/SPEC.md": "# tasks\n- [ ] AC-01: ok\n",
    "src/features/tasks/mod.rs": "pub fn run() {}\n",
    "src/features/tasks/internal.rs": "pub fn helper() {}\n",
    "src/features/tasks/tasks_test.rs": "#[test]\nfn ac01() {}\n",
    "src/features/calc-core/mod.rs": "pub fn calc() {}\n",
    "src/features/author/mod.rs": "pub fn author() {}\n",
    "src/features/receipt/SPEC.md": "# receipt\n- [ ] AC-01: ok\n",
    "src/features/receipt/receipt_test.rs": "#[test]\nfn ac01() {}\n",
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

    // 1. Explicit exempt slice skips skipIfE2eExempt step
    const exemptRes = runNode(VERIFY_TASK, dir, ["calc-core"]);
    assert.equal(exemptRes.status, 0, exemptRes.stderr);
    assert.match(exemptRes.stdout, /^RUN:unit:calc-core$/m);
    assert.match(exemptRes.stdout, /\[SKIP\] e2e-slice \(sdd\.e2eExemptSlices\)/);
    assert.doesNotMatch(exemptRes.stdout, /RUN:e2e:calc-core/);

    // 2. 'author' slice does NOT falsely trigger auth escalation
    fs.appendFileSync(path.join(dir, "src/features/author/mod.rs"), "// tweak\n", "utf8");
    const authorRes = runNode(VERIFY_TASK, dir, ["--changed"]);
    assert.equal(authorRes.status, 0, authorRes.stderr);
    assert.match(authorRes.stdout, /^RUN:unit:author$/m);
    assert.doesNotMatch(authorRes.stdout, /verify:full へ昇格/);
    assert.equal(git(["checkout", "--", "src/features/author/mod.rs"]).status, 0);

    // 3. Cargo.toml and fullTriggerPaths escalate to verify:full
    for (const trigger of ["Cargo.toml", "templates/ui/controls.html", "migrations/0001_init.sql"]) {
      fs.appendFileSync(path.join(dir, trigger), "\n", "utf8");
      const escRes = runNode(VERIFY_TASK, dir, ["--changed"]);
      assert.equal(escRes.status, 0, `${trigger}: ${escRes.stderr}`);
      assert.match(escRes.stdout, /verify:full へ昇格/, `expected escalation for ${trigger}`);
      assert.match(escRes.stdout, /RUN:full-escalated/);
      assert.equal(git(["checkout", "--", trigger]).status, 0);
    }

    // 4. Review Surface classifies specs, public API, spec-less test edit, and counts only code/SQL harness-allow
    fs.appendFileSync(path.join(dir, "src/features/tasks/SPEC.md"), "- [ ] AC-02: edit\n", "utf8");
    fs.appendFileSync(path.join(dir, "src/features/tasks/mod.rs"), "// harness-allow: 移行期間中の公開口互換\n", "utf8");
    fs.appendFileSync(path.join(dir, "src/features/tasks/tasks_test.rs"), "// synced\n", "utf8");
    fs.appendFileSync(path.join(dir, "src/features/receipt/receipt_test.rs"), "// weakened?\n", "utf8");
    fs.appendFileSync(path.join(dir, "docs/NOTES.md"), "- mention harness-allow: in markdown\n", "utf8");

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
    assert.match(surfaceRes.stdout, /仕様・Why \(1\): src\/features\/tasks\/SPEC\.md/);
    assert.match(surfaceRes.stdout, /公開契約・DB変更 \(1\): src\/features\/tasks\/mod\.rs/);
    assert.match(surfaceRes.stdout, /仕様未変更の既存テスト変更 \(1\): \[要確認\] src\/features\/receipt\/receipt_test\.rs/);
    assert.match(surfaceRes.stdout, /::warning file=src\/features\/receipt\/receipt_test\.rs::/);
    const md = fs.readFileSync(summaryFile, "utf8");
    assert.match(md, /New `harness-allow` lines: 1\)/);

    // 5. verify-full Fail-Fast
    fs.writeFileSync(
      path.join(dir, "harness.config.json"),
      JSON.stringify(
        baseConfig({
          verify: {
            task: [{ name: "t", cmd: `${process.execPath} -e "process.exit(0)"` }],
            full: [
              { name: "first", cmd: `${process.execPath} -e "console.log('step-1')"` },
              { name: "second", cmd: `${process.execPath} -e "process.exit(2)"` },
              { name: "third", cmd: `${process.execPath} -e "console.log('step-3-should-not-run')"` },
            ],
          },
        })
      ),
      "utf8"
    );
    const fullFailRes = runNode(VERIFY_FULL, dir);
    assert.equal(fullFailRes.status, 1);
    assert.match(fullFailRes.stdout, /step-1/);
    assert.doesNotMatch(fullFailRes.stdout, /step-3-should-not-run/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-commit: blocks Core Rules edits/renames while allowing Project Config with notice and running harness", () => {
  const repoRoot = path.resolve(SCRIPT_DIR, "..");
  const dir = createWorkspace({
    ".ai-rules/00-core-immutable.md": "# Core\n- rule\n",
    ".ai-rules/10-project-config.md": "# Config\n- stack\n",
    ".ai-rules/20-project-mutable.md": "# Mutable\n- note\n",
    "docs/PRODUCT_SPEC.md": "# Product\n- overview\n",
    "DESIGN.md": "# Design\n- minimal\n",
    "docs/AI_DEV_PLAYBOOK.md": "# Playbook\n",
    "harness.config.json": JSON.stringify(baseConfig()),
    ".github/workflows/ci.yml": "name: CI\n",
    "README.md": "# App\n",
  });
  try {
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".githooks"), { recursive: true });
    for (const name of ["check-harness.mjs", "sync-ai-rules.mjs"]) {
      fs.copyFileSync(path.join(SCRIPT_DIR, name), path.join(dir, "scripts", name));
    }
    const hookDst = path.join(dir, ".githooks/pre-commit");
    fs.copyFileSync(path.join(repoRoot, ".githooks/pre-commit"), hookDst);
    fs.chmodSync(hookDst, 0o755);
    assert.equal(runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir).status, 0);

    const git = (gitArgs, envExtra = {}) =>
      spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...gitArgs], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ""}`, ...envExtra },
      });

    assert.equal(git(["init", "-b", "main"]).status, 0);
    assert.equal(git(["config", "core.hooksPath", ".githooks"]).status, 0);
    assert.equal(git(["config", "diff.renames", "true"]).status, 0);
    assert.equal(git(["add", "-A"]).status, 0);
    assert.equal(git(["commit", "-m", "initial"]).status, 0);

    // 1. Project Configuration edit passes with NOTICE
    fs.writeFileSync(path.join(dir, ".ai-rules/10-project-config.md"), "# Config\n- updated\n", "utf8");
    assert.equal(runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir).status, 0);
    assert.equal(git(["add", ".ai-rules/10-project-config.md", "AGENTS.md"]).status, 0);
    const cfgRes = git(["commit", "-m", "chore: update config"]);
    assert.equal(cfgRes.status, 0, cfgRes.stderr);
    assert.match(cfgRes.stderr, /NOTICE: Project Configuration file\(s\) modified/);

    // 2. Core Rules edit blocked
    fs.writeFileSync(path.join(dir, ".ai-rules/00-core-immutable.md"), "# Core\n- tampered\n", "utf8");
    assert.equal(runNode(path.join(dir, "scripts/sync-ai-rules.mjs"), dir).status, 0);
    assert.equal(git(["add", ".ai-rules/00-core-immutable.md", "AGENTS.md"]).status, 0);
    const coreRes = git(["commit", "-m", "chore: tamper"]);
    assert.equal(coreRes.status, 1);
    assert.match(coreRes.stderr, /Direct modification of Core Rules \/ harness file\(s\) is blocked/);
    assert.equal(git(["reset", "--hard", "HEAD"]).status, 0);

    // 3. Core Rules rename blocked even with diff.renames=true
    assert.equal(git(["mv", "docs/AI_DEV_PLAYBOOK.md", "docs/MOVED.md"]).status, 0);
    const renameRes = git(["commit", "-m", "chore: rename core"]);
    assert.equal(renameRes.status, 1);
    assert.match(renameRes.stderr, /docs\/AI_DEV_PLAYBOOK\.md/);
    assert.equal(git(["reset", "--hard", "HEAD"]).status, 0);

    // 4. ALLOW_IMMUTABLE_EDIT=1 in initialized app still runs check-harness
    fs.writeFileSync(path.join(dir, ".ai-rules/00-core-immutable.md"), "# Core\n- intentional\n", "utf8");
    assert.equal(git(["add", ".ai-rules/00-core-immutable.md"]).status, 0);
    const desyncRes = git(["commit", "-m", "chore: unsynced"], { ALLOW_IMMUTABLE_EDIT: "1" });
    assert.equal(desyncRes.status, 1);
    assert.match(desyncRes.stderr, /AGENTS\.md is out of sync/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("template integrity: harness.config.json, pre-commit syntax, and Core Rules protection lists stay in sync", () => {
  const repoRoot = path.resolve(SCRIPT_DIR, "..");

  const rawConfig = fs.readFileSync(path.join(repoRoot, "harness.config.json"), "utf8");
  const parsedConfig = JSON.parse(rawConfig);
  assert.ok(Array.isArray(parsedConfig.verify?.task) && parsedConfig.verify.task.length > 0);
  assert.ok(Array.isArray(parsedConfig.verify?.full) && parsedConfig.verify.full.length > 0);
  const e2eSliceStep = parsedConfig.verify.task.find((s) => s && typeof s === "object" && s.name === "e2e-slice");
  assert.equal(e2eSliceStep?.skipIfE2eExempt, true);
  const bootstrapExists = fs.existsSync(path.join(repoRoot, "BOOTSTRAP.md"));
  assert.equal(Boolean(parsedConfig._initRequired), bootstrapExists);

  const hookPath = path.join(repoRoot, ".githooks/pre-commit");
  const shCheck = spawnSync("sh", ["-n", hookPath], { encoding: "utf8" });
  assert.equal(shCheck.status, 0, shCheck.stderr);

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
    assert.ok(fs.existsSync(path.join(repoRoot, "DESIGN.md")), "DESIGN.md template must exist in template repository");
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

test("trace: supports Ruby Minitest/RSpec (no parens, in-body skip, xit) and Python pytest", () => {
  const dirRuby = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig({
        sdd: { unitTestRegex: "_(?:test|spec)\\.rb$", e2eTestRegex: "\\.e2e\\.ts$" },
      }),
      trace: { enabled: true },
    }),
    "docs/PRODUCT_SPEC.md": "# Product\n- rules\n",
    "src/features/labels/SPEC.md": "# Labels\n- [ ] AC-01: create\n- [ ] AC-02: delete\n",
    "src/features/labels/labels_test.rb": [
      'test "AC-01: creates label" do',
      "  assert true",
      "end",
      "# AC-02",
      "def test_deletes_label",
      "  assert true",
      "end",
    ].join("\n"),
  });
  const dirPython = createWorkspace({
    "harness.config.json": JSON.stringify({
      ...baseConfig({
        sdd: { unitTestRegex: "^test_.*\\.py$", e2eTestRegex: "_e2e\\.py$" },
      }),
      trace: { enabled: true },
    }),
    "docs/PRODUCT_SPEC.md": "# Product\n- rules\n",
    "src/features/datasets/SPEC.md": "# Datasets\n- [ ] AC-01: upload\n- [ ] AC-02: chart\n",
    "src/features/datasets/test_datasets.py": [
      "# AC-01",
      "def test_upload_csv():",
      "    assert True",
    ].join("\n"),
    "src/features/datasets/datasets_e2e.py": [
      "# AC-02",
      "def test_chart_renders(page):",
      "    assert True",
    ].join("\n"),
  });
  try {
    assert.equal(runNode(CHECK_HARNESS, dirRuby, ["--only=trace"]).status, 0);
    assert.equal(runNode(CHECK_HARNESS, dirPython, ["--only=trace"]).status, 0);

    // Ruby in-body skip + xit must fail
    fs.writeFileSync(
      path.join(dirRuby, "src/features/labels/labels_test.rb"),
      [
        'test "AC-01: creates label" do',
        '  skip "temporary"',
        "end",
        'xit "AC-02: deletes label" do',
        "end",
      ].join("\n"),
      "utf8"
    );
    const rbFail = runNode(CHECK_HARNESS, dirRuby, ["--only=trace"]);
    assert.equal(rbFail.status, 1);
    assert.match(rbFail.stderr, /AC-01.*スキップ\/無効化できません/);
    assert.match(rbFail.stderr, /AC-02.*スキップ\/無効化できません/);

    // Python @pytest.mark.skip above async def + pytest.skip inside def must fail
    fs.writeFileSync(
      path.join(dirPython, "src/features/datasets/test_datasets.py"),
      [
        "# AC-01",
        '@pytest.mark.skip(reason="broken")',
        "@pytest.mark.asyncio",
        "async def test_upload_csv():",
        "    assert True",
      ].join("\n"),
      "utf8"
    );
    fs.writeFileSync(
      path.join(dirPython, "src/features/datasets/datasets_e2e.py"),
      [
        "# AC-02",
        "def test_chart_renders(page):",
        '    pytest.skip("temp")',
      ].join("\n"),
      "utf8"
    );
    const pyFail = runNode(CHECK_HARNESS, dirPython, ["--only=trace"]);
    assert.equal(pyFail.status, 1);
    assert.match(pyFail.stderr, /AC-01.*スキップ\/無効化できません/);
    assert.match(pyFail.stderr, /AC-02.*スキップ\/無効化できません/);
  } finally {
    fs.rmSync(dirRuby, { recursive: true, force: true });
    fs.rmSync(dirPython, { recursive: true, force: true });
  }
});

test("e2e-hygiene: supports Python pytest-playwright (preserves # in CSS selectors and audits # harness-allow)", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        e2eHygiene: { dirs: ["e2e"], fileRegex: "_e2e\\.py$" },
      })
    ),
    "e2e/test_app_e2e.py": [
      "@pytest.mark.only",
      "def test_focus(page):",
      '    page.locator("form #submit").click(); page.wait_for_timeout(500)',
      '    time.sleep(1)  # harness-allow: 外部ポーリング安定待ちの一時例外',
      "    # page.wait_for_timeout(999) comment must be ignored",
      '@pytest.mark.skip(reason="later")',
      "def test_skipped(): pass",
    ].join("\n"),
  });
  try {
    const res = runNode(CHECK_HARNESS, dir, ["--only=e2e-hygiene", "--all"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /e2e\/test_app_e2e\.py:1: @pytest\.mark\.only が残っています/);
    assert.match(res.stderr, /e2e\/test_app_e2e\.py:3: 固定時間待機（wait_for_timeout \/ sleep）/);
    assert.doesNotMatch(res.stderr, /:5:/);
    assert.match(res.stderr, /e2e\/test_app_e2e\.py:6: スキップ指定/);
    assert.match(res.stdout, /\[INFO\] harness-allow 検出 \(1件\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-task --changed: detects Rails db/migrate, schema.rb, Gemfile, packwerk.yml and Python alembic/ruff", () => {
  const dir = createWorkspace({
    "harness.config.json": JSON.stringify(
      baseConfig({
        verify: {
          task: [{ name: "unit", cmd: `${process.execPath} -e "console.log('RUN:task')"` }],
          full: [{ name: "full", cmd: `${process.execPath} -e "console.log('RUN:full-escalated')"` }],
        },
      })
    ),
    "db/migrate/20260101_create_labels.rb": "class CreateLabels; end\n",
    "db/schema.rb": "ActiveRecord::Schema.define {}\n",
    "Gemfile": 'source "https://rubygems.org"\n',
    "packwerk.yml": "package_paths:\n  - packs/*\n",
    "alembic/versions/0001_init.py": "def upgrade(): pass\n",
    "ruff.toml": "line-length = 100\n",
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

    for (const file of [
      "db/migrate/20260101_create_labels.rb",
      "db/schema.rb",
      "Gemfile",
      "packwerk.yml",
      "alembic/versions/0001_init.py",
      "ruff.toml",
    ]) {
      fs.appendFileSync(path.join(dir, file), "\n", "utf8");
      const res = runNode(VERIFY_TASK, dir, ["--changed"]);
      assert.equal(res.status, 0, `${file}: ${res.stderr}`);
      assert.match(res.stdout, /verify:full へ昇格/, `expected escalation for ${file}`);
      assert.match(res.stdout, /RUN:full-escalated/);
      if (file.includes("migrate") || file.includes("schema.rb") || file.includes("alembic")) {
        assert.match(res.stdout, new RegExp(`公開契約・DB変更 \\(1\\): ${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      }
      assert.equal(git(["checkout", "--", file]).status, 0);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
