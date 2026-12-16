# AI Web App Template ガイド（思想・構成・保守）

本ドキュメントは、テンプレートリポジトリ自体の設計思想・ファイル構成・ハーネス仕様・保守手順をまとめたガイドです。開発対象アプリ固有の起動手順や概要はルートの `README.md`、日常のAIタスク実行手順は [docs/AI_DEV_PLAYBOOK.md](AI_DEV_PLAYBOOK.md) に分離しています。

---

## 1. 設計思想と適用範囲（Sweet Spot）

- **言語・フレームワーク非依存（薄い汎用コア＋スタックネイティブ拡張）:** TypeScript（Next.js / Vite+React / Hono 等）、Rust（Axum / Askama + HTMX 等）、Go、Python 等の特定スタックへ固定せず、**本当に言語非依存かつ既存ツールで代替できない骨格**（ルール同期・軽量SDD・`trace`・E2E衛生・SQL安全性・単一ランナー・Review Surface・Core Rules保護）だけを薄い汎用コアとして持ちます。
- **言語ネイティブ機構の優先（空振り `[PASS]` の排除）:** 境界分離やモック禁止・静的品質チェックを自前の正規表現パーサで抱え込むと、対象外言語で空振り `[PASS]` を起こし保守負担も増大します。本テンプレートはスタック確定後に**言語ネイティブの強制機構**（Rust なら Cargo Workspace のクレート分離＋`clippy -D warnings`、TypeScript なら ESLint / Biome / `dependency-cruiser` / `server-only`＋型チェック、Go なら `internal/` 可視性＋`go/parser` テスト等）へ委譲し、コンパイラ／標準 Linter が見ない層（テンプレート・CSSトークン・認可ラッパー等）だけを `scripts/project-checks/*`（`customChecks`）で薄く補います。なお Go や Rust 等のパッケージ／クレート単位言語では、`boundary.publicApiFiles` は Review Surface 用の公開契約ファイル指定として使い、物理隠蔽は言語ネイティブの可視性機構（`internal/` サブパッケージやクレート分離）で行います。
- **視覚デザイン・品質下限の3層分担:** デザインの統一性や余白リズムはルートの `DESIGN.md` やデザイン系スキルで規定し、自動 E2E は壊れない下限（横はみ出し・ロケータ・エラー監視・`@axe-core/playwright` 実行時アクセシビリティ監査・基礎セキュリティヘッダ/Cookie・`/healthz` 疎通）に徹します。整列ズレや重なり等の視覚 QA は、UI 変更時に AI 自身が Desktop / Mobile スクリーンショットを視覚確認して自己修正する運用を推奨します。
- **小規模から業務中規模まで精度を落とさない4つの設計軸:**
  1. **薄い汎用ハーネス＋Fail-Closed 設定検証:** `scripts/check-harness.mjs` は `harness.config.json` の未知キー／型ミスを即時ブロックし、対象ファイル 0 件のステージは必ず `[SKIP]` として誤認を防ぎます。
  2. **人間のレビュー面（Review Surface）の自動分離と多言語 `trace`:** `verify-task.mjs --changed`（または `--review-surface`）と PR CI Summary が、変更を「人間が握るべき仕様（`SPEC.md` / `PRODUCT_SPEC.md`）・公開契約・DBマイグレーション・認可/設定（`harness-allow`）・仕様未変更の既存テスト書き換え」と「機械検証に委ねるスライス内部実装」に自動分離します。中規模向けオプション `trace.enabled: true` を有効化すると、`SPEC.md` の `AC-01`... とテスト（JS/TS・Rust・Go・Python 対応）の双方向網羅を機械保証します。
  3. **「コードから分かる一覧」の手動二重管理の排除:** `docs/PRODUCT_SPEC.md` には画面一覧やスライス一覧を転記せず、コードから読めない「Why・データ不変条件・横断業務ルール（権限・状態遷移制約）」のみを記載します。
  4. **並列AIエージェントで衝突しない非中央集権運用:** 日常のスライス追加・改修は対象スライス配下だけで完結し、中央ファイル（`PRODUCT_SPEC.md`・`README.md`）への毎回編集を不要にすることでマージ競合を防ぎます。
- **動作前提:** 補助スクリプト実行用に Node.js 20+、ローカルの `.githooks/pre-commit` 用に POSIX シェル環境（macOS / Linux / WSL / Git Bash）を利用します。

---

## 2. ファイル構成と保護区分

| パス | 役割 | 保護区分 | 初期化後の扱い |
| :--- | :--- | :--- | :--- |
| `BOOTSTRAP.md` | 初回ヒアリング・構成確定・スキャフォールディング標準要件 | 導入用 | ステップ2完了時に削除 |
| `.ai-rules/00-core-immutable.md` | AI駆動開発コア規約（境界・検証マトリクス・Rule of Three・安全境界） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `.ai-rules/10-project-config.md` | プロジェクト固有設定（スタック・境界強制方針・検証コマンド・UI/認可ガードレール） | **Project Config**（合意のうえ更新可） | 構成変更時に更新 → `AGENTS.md` 同期 |
| `.ai-rules/20-project-mutable.md` | AI自律学習メモ（上限50行） | **Mutable** | 知見獲得時にAI更新 → `AGENTS.md` 同期 |
| `AGENTS.md` | `.ai-rules/{00,10,20}` から自動生成されるAI向け規範 | 自動生成物 | `node scripts/sync-ai-rules.mjs` で同期 |
| `docs/PRODUCT_SPEC.md` | プロダクトの Why・中核データ不変条件・横断業務ルール | アプリ仕様 | 横断制約変更時のみ更新 |
| `DESIGN.md` | UI の視覚言語 7 セクション（トーン・カラー役割・タイポ＆余白・奥行き・主要コンポーネント・レスポンシブ・Do/Don't、目安50〜80行） | アプリデザイン規範 | デザイン方針変更時に更新 |
| `docs/AI_DEV_PLAYBOOK.md` | 日常開発の標準実行手順（Phase 1〜6）・SPECテンプレ・報告形式 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `docs/TEMPLATE_GUIDE.md` | 本ファイル（テンプレートの思想・ハーネス仕様・保守手順） | テンプレートガイド | 必要時に参照（不要ならアプリ側で削除可） |
| `harness.config.json` | 境界ディレクトリ・SDD・`trace`・`e2eHygiene`・`migrationSafety`・`customChecks`・`verify` 定義 | **Project Config**（合意のうえ更新可） | 構成変更・段階拡張時に更新 |
| `scripts/project-checks/*` | コンパイラが見ない層向けの現場固有チェック（`customChecks` から実行、最小テスト併設推奨） | **Project Config**（合意のうえ追加・更新可） | 開発の中で継続的に追加・洗練 |
| `scripts/check-harness.mjs` | 6ステージ言語非依存ハーネス（設定キーFail-Closed検証＋`rules`/`sdd`/`trace`/`e2e-hygiene`/`migration-safety`/`custom`） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/check-harness.test.mjs` | ハーネス・同期・検証ランナーのゼロ依存自己テスト（`node --test`） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/sync-ai-rules.mjs` | `.ai-rules/` → `AGENTS.md` 同期＆未初期化・プレースホルダ検知 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/verify-task.mjs` | `harness.config.json` の `verify.task` を単一Nodeプロセスで直列実行（`<slice>` / `--changed` / `--review-surface` 対応） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/verify-full.mjs` | `harness.config.json` の `verify.full` を単一Nodeプロセスで直列実行 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `.githooks/pre-commit` | Core Rules ロック・Project Config 変更通知・未ステージ設定/仕様ブロック＆作業ツリー警告・`check-harness.mjs` 実行 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `.github/workflows/ci.yml` | シークレットスキャン（`gitleaks`）＋ハーネス自己テスト＋ `check:harness` ＋ PR時 Core Rules 変更保護＆ Human Review Surface 自動分類サマリー＋ `verify:full` CI | **Project Config**（合意のうえ更新可） | 構成変更時に更新 |
| `.github/CODEOWNERS` | Core Rules・CI ワークフロー・Project Config の人間レビュー必須化用ひな形（初期状態はコメントアウト） | 任意設定 | 利用時にハンドル置換＆コメント解除 |
| `README.md` | テンプレート最小案内（初期化時にアプリ説明書へ全面書き換え） | アプリ説明書 | アプリ説明書として継続更新 |

---

## 3. ハーネスの責務境界（6ステージ構成）

### 機械検証する項目（`scripts/check-harness.mjs`）
1. **`rules`:** 未初期化マーカー・プレースホルダ残存、`BOOTSTRAP.md` 残存、`20-project-mutable.md` 行数上限、`AGENTS.md` 同期一致
2. **`sdd`:** `docs/PRODUCT_SPEC.md` 存在・非空、各スライスの `SPEC.md` 存在・行数上限、単体/結合テスト存在（`sdd.unitTestRegex` で全言語対応）、E2Eテスト存在（`sdd.e2eExemptSlices` でUIなしスライスのみ除外可）
3. **`trace`（`trace: true` または `trace.enabled: true` 時のみ実行）:** 各スライス `SPEC.md` の受け入れ基準（`AC-01`...）とスライス内テスト（JS/TS `test`/`it`・Rust `#[test]`/`#[tokio::test]`・Go `func Test`・Python `def test_`・Ruby `test "..." do`/`it "..." do`/`def test_`）の1対1双方向網羅、孤児ID参照の禁止、トレース対象テストでのスキップ（`.skip`/`.skipIf`/`.todo`/`.fixme`/`#[ignore]`/`@pytest.mark.skip`/`@pytest.mark.xfail`/`pytest.skip`/`xit`/`skip`/`pending`）禁止
4. **`e2e-hygiene`:** JS/TS（`.only`/`.skip`/`.skipIf`/`.fixme`/`waitForTimeout`/`setTimeout`）・Python（`@pytest.mark.only`/`@pytest.mark.skip`/`xfail`/`pytest.skip`/`wait_for_timeout`/`time.sleep`/`asyncio.sleep`）・Ruby（`fit`/`focus: true`/`xit`/`skip`/`pending`/`wait_for_timeout`/`sleep`）をファイル拡張子別に検査し、`harness-allow`（`//` または `#`）件数・理由をサマリー出力（対象0件時は `[SKIP]`）
5. **`migration-safety`:** マイグレーションSQL（`migrations/`・`prisma/migrations/`・`drizzle/` 等、未作成時は `[SKIP]`）における破壊的DDL（`DROP TABLE`・`DROP COLUMN`・`TRUNCATE`）および後方互換性のない `ALTER TABLE ... ADD COLUMN ... NOT NULL`（`DEFAULT` 未指定）を Fail-Closed でブロック（人間承認済み例外のみ `-- harness-allow: <5文字以上の理由>` で許可）。Rails（`db/migrate/*.rb`）・Alembic・Django 等のコード系マイグレーション採用時は、言語ネイティブ機構（`strong_migrations` 等）または `scripts/project-checks/*` で破壊的操作を補完する。
6. **`custom`（現場拡張 Fail-Closed スロット）:** `harness.config.json` の `customChecks`（`scripts/project-checks/*`）を順次実行。テンプレート・CSSトークン・認可ラッパー等の固有チェックを最小の単体テスト付きで運用する。

### 現場でハーネスを洗練させる進化サイクル
1. **初回遭遇の罠・回避策:** タスク完了時（Phase 6）に AI が `.ai-rules/20-project-mutable.md` へ自動記録する。
2. **再発する罠・機械化できる規約:** 言語ネイティブ Linter（Clippy / ESLint / Biome 等）や `scripts/project-checks/*`（`customChecks`）へ昇格させ、該当メモを `20-project-mutable.md` から削除（卒業）する。これにより 50 行上限を「制限」ではなく「機械化を促す圧力」として機能させる。

---

## 4. 検証ランナー（`verify:task` / `verify:full`）の仕組み

パッケージマネージャの多重ネストによるメモリ圧迫を避けるため、`harness.config.json` の `verify` 定義を単一 Node プロセスから直列・Fail-Fast 実行します。序盤（〜5スライス前後）は `verify:full` 自体が高速なため全件検証中心で安全に回し、スライス数が増えてから `verify:task <slice>` / `--changed` による差分検証ループが真価を発揮します。中規模時にナビ追加等で共有レイアウト編集による `verify:full` 昇格が頻発する場合は、ナビ項目を設定配列／レジストリ駆動にして共有レイアウト編集を減らすと高速ループを維持しやすくなります。また `modern-web-guidance` の `legacy-scan` を `verify:full` へ組み込む場合は、オフライン・サンドボックス環境で止まらないよう `devDependencies` 固定やキャッシュ優先（`npx --offline` フォールバック）・CI 実行を検討してください（SSR テンプレートでは実装前の `search` / `retrieve` 参照を主とし、`legacy-scan` は CSS/JS 補助監査と位置づけます）。Python `import-linter` 等でスライス増加時の契約更新漏れを防ぎたい場合は、他スライス内部モジュールへの直接 import 禁止を `scripts/project-checks/*` で薄く補うのも有効です。各ステップは Node.js の `shell: true`（Windows では `cmd.exe`）経由で実行されるため、クロスプラットフォーム互換性を保つ場合は `NODE_ENV=test ...` 等の POSIX 固有構文を避けてください。

```bash
# 変更差分から自動判定（共有領域・認証・DBスキーマ/マイグレーション・.ai-rules・主要マニフェスト/設定・verify.fullTriggerPaths 変更時は自動で verify:full へ昇格）
node scripts/verify-task.mjs --changed

# 特定ブランチ差分を含めて自動判定（PR前など）
node scripts/verify-task.mjs --changed --base=main

# 人間がレビューすべき変更面（仕様・公開契約/DB変更・認可/設定・仕様未変更の既存テスト書き換え）のみを分類表示
node scripts/verify-task.mjs --review-surface
node scripts/verify-task.mjs --review-surface --base=main

# スライス指定実行（{slice} プレースホルダを置換）
node scripts/verify-task.mjs <slice>

# 全件検証 / コマンド確認のみ
node scripts/verify-full.mjs
node scripts/verify-task.mjs --changed --dry-run
```

### 参考：確定済み `harness.config.json` サンプル（TypeScript / Rust）

#### TypeScript フルスタック例
```json
{
  "boundary": {
    "sliceDir": "src/features",
    "publicApiFiles": ["index.ts", "server.ts"],
    "sharedDir": "src/shared",
    "sharedUiDir": "src/shared/ui",
    "sharedDomainDir": "src/shared/domain",
    "appDir": "src/app"
  },
  "sdd": {
    "productSpecPath": "docs/PRODUCT_SPEC.md",
    "specFileName": "SPEC.md",
    "maxSpecLines": 50,
    "unitTestRegex": "\\.(test|spec)\\.(ts|tsx|js|jsx)$",
    "e2eTestRegex": "\\.e2e\\.(ts|tsx|js|jsx)$",
    "requireUnitTest": true,
    "requireE2eTest": true,
    "e2eExemptSlices": ["calc-core"]
  },
  "e2eHygiene": {
    "dirs": ["src/features", "e2e"],
    "fileRegex": "\\.e2e\\.(ts|tsx|js|jsx)$"
  },
  "customChecks": [],
  "verify": {
    "fullTriggerPaths": ["prisma/schema.prisma"],
    "task": [
      { "name": "harness", "cmd": "node scripts/check-harness.mjs" },
      { "name": "static", "cmd": "pnpm exec tsc --noEmit && pnpm exec eslint ." },
      {
        "name": "unit",
        "cmd": "pnpm exec vitest run src/features/{slice}",
        "cmdWhenNoSlice": "pnpm exec vitest run"
      },
      {
        "name": "e2e-slice",
        "cmd": "pnpm exec playwright test src/features/{slice}",
        "cmdWhenNoSlice": null,
        "skipIfE2eExempt": true
      },
      { "name": "e2e-smoke", "cmd": "pnpm exec playwright test e2e/smoke.e2e.ts" }
    ],
    "full": [
      { "name": "harness", "cmd": "node scripts/check-harness.mjs" },
      { "name": "static", "cmd": "pnpm exec tsc --noEmit && pnpm exec eslint ." },
      { "name": "unit", "cmd": "pnpm exec vitest run" },
      { "name": "e2e", "cmd": "pnpm exec playwright test" },
      { "name": "modern-web", "cmd": "npm run audit:modern-web" }
    ]
  }
}
```

#### Rust SSR + HTMX 例（境界は Cargo Workspace + Clippy で強制）
```json
{
  "boundary": {
    "sliceDir": "src/features",
    "publicApiFiles": ["mod.rs"],
    "sharedDir": "src/shared",
    "sharedUiDir": "templates/ui",
    "sharedDomainDir": "crates/domain",
    "appDir": "src/app"
  },
  "sdd": {
    "productSpecPath": "docs/PRODUCT_SPEC.md",
    "specFileName": "SPEC.md",
    "maxSpecLines": 50,
    "unitTestRegex": "_test\\.rs$",
    "e2eTestRegex": "\\.e2e\\.ts$",
    "requireUnitTest": true,
    "requireE2eTest": true,
    "e2eExemptSlices": []
  },
  "e2eHygiene": {
    "dirs": ["src/features", "e2e"],
    "fileRegex": "\\.e2e\\.ts$"
  },
  "customChecks": [
    { "name": "ui-guard", "cmd": "node scripts/project-checks/check-ui-guard.mjs" }
  ],
  "verify": {
    "fullTriggerPaths": ["templates/ui", "static/tokens.css"],
    "task": [
      { "name": "harness", "cmd": "node scripts/check-harness.mjs" },
      { "name": "static", "cmd": "cargo fmt --check && cargo clippy --all-targets -- -D warnings" },
      { "name": "unit", "cmd": "cargo test {slice}", "cmdWhenNoSlice": "cargo test" },
      {
        "name": "e2e-slice",
        "cmd": "npx playwright test src/features/{slice}",
        "cmdWhenNoSlice": null,
        "skipIfE2eExempt": true
      },
      { "name": "e2e-smoke", "cmd": "npx playwright test e2e/smoke.e2e.ts" }
    ],
    "full": [
      { "name": "harness", "cmd": "node scripts/check-harness.mjs" },
      { "name": "static", "cmd": "cargo fmt --check && cargo clippy --all-targets -- -D warnings" },
      { "name": "unit", "cmd": "cargo test" },
      { "name": "e2e", "cmd": "npx playwright test" },
      { "name": "modern-web", "cmd": "npm run audit:modern-web" }
    ]
  }
}
```

---

## 5. Project Configuration の変更と冪等な再設定

- 初回初期化後に技術スタック・ディレクトリ構成・`e2eExemptSlices`・検証コマンド・CI を変更する場合は、`.ai-rules/10-project-config.md`・`harness.config.json`・`.github/workflows/ci.yml` を合意のうえ更新し、`node scripts/sync-ai-rules.mjs` と `node scripts/check-harness.mjs` を実行します（`.githooks/pre-commit` は変更を警告表示しつつコミットをブロックしません）。
- `node scripts/sync-ai-rules.mjs` は既存アプリ実装や `.ai-rules/20-project-mutable.md` を破壊しない冪等操作です。

---

## 6. テンプレートリポジトリ保守時の手順（人間向け）

1. **ハーネス自己テストの実行（依存インストール不要）:**
   ```bash
   node --test scripts/check-harness.test.mjs
   ```
2. **Core Rules / テンプレート本体を意図的に更新してコミットする場合:**
   ```bash
   git add -A && ALLOW_IMMUTABLE_EDIT=1 git commit -m "<commit message>"
   ```
   （`BOOTSTRAP.md` が残るテンプレート保守モードでは全チェックをバイパスし、初期化済みアプリ運用モードでは Core Rules ロックのみ解除して未ステージ検査と `check-harness.mjs` を継続実行します）
3. **GitHub ブランチ保護（推奨）:**
   新規アプリリポジトリの **Settings → Rules → Rulesets** で `main` ブランチの Required status checks に `Secret Scan (Gitleaks)`・`Harness Check (Fail-Fast)`・`Full Verification (verify:full)` を登録すると、ローカルフック迂回時も確実に保護できます。さらに `.github/workflows/ci.yml` 自体の改変によるガード無効化を防ぐため、同梱の `.github/CODEOWNERS`（`@your-github-handle` を置換してコメント解除）と Rulesets の「Require review from Code Owners」を併用することを推奨します。
4. **Gitleaks がテスト用ダミー値を誤検知した場合:**
   テストフィクスチャのダミー鍵・ダミーJWT等が `Secret Scan (Gitleaks)` で誤検知された場合は、該当行のコメントへ `gitleaks:allow` を付与するか、ルートに `.gitleaksignore` を配置して該当フィンガープリントのみ明示除外してください（本物のシークレットには使用禁止）。
