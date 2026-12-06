<!-- INIT_REQUIRED -->
# プロジェクト固有ルール（Project Immutable）

## 環境・依存
- **技術スタック:** {{TECH_STACK}}
- **使用AIエージェント:** {{AI_AGENT}}
- **依存管理・タスクランナー:** {{PACKAGE_MANAGER_AND_PINNED_VERSIONS}}

## ディレクトリ・境界・仕様
- **スライス配置先:** {{SLICE_DIR}}
- **Public API:** {{PUBLIC_API_RULE}}
- **仕様書配置（軽量SDD）:**
  - プロダクト全体地図: `docs/PRODUCT_SPEC.md`（業務・画面・データモデル・スライス一覧のみ。技術規約は書かない）
  - 機能単位の現行仕様: `{{SLICE_DIR}}/SPEC.md`（20〜30行程度のLiving Spec）
- **共有ドメイン領域:** {{SHARED_DOMAIN_DIR}}
- **共有UI・デザイントークン領域:** {{SHARED_UI_AND_THEME_DIR}}
- **共有UIカタログ:** {{SHARED_UI_CATALOG_PATH}}
- **編集禁止領域:** {{READONLY_PATHS}}

## Web標準・デザイン規約
- **Baselineターゲット:** This project's Baseline target is {{BASELINE_TARGET}}.
- **UIガードレール:** {{UI_GUARDRAIL_LINTER_RULES}}
- **モダンWeb監査（legacy-scan）:** 機能完成時・大きなUI改修の区切りで `audit:modern-web`（`legacy-scan`）を実行し、ネイティブHTML/CSSへ置き換え可能なJSやレガシー記述を除去する。意図的に維持する箇所のみ理由を記録する。

## テスト・E2E規約
- **テスト・E2Eツールと配置先:** {{TEST_AND_E2E_TOOLS_AND_PATHS}}
- **E2E必須検証対象:** `SPEC.md` の主要ユーザー導線（正常系＋主要異常系）、画面遷移・データ永続化、ネイティブHTML/CSS UI（`<dialog>`・Popover・フォーム等）の実ブラウザ挙動、コンソールエラー/未処理例外/意図しない5xxのゼロ保証、主要ビューポート（Desktop/Mobile）での致命的レイアウト崩れがないこと。
- **E2E実行区分:**
  - 通常タスク（特定スライスのみの変更）: 変更スライスのE2E ＋ `test:e2e:smoke` を必須実行。
  - 機能完成時・共有UI/共有ドメイン/認証/レイアウト変更時: `test:e2e`（全件）を必須実行。
- **テスト環境分離・デバッグ:** {{E2E_ENV_ISOLATION_AND_TRACE_POLICY}}

## 事前承認が必要な操作
- {{PRE_APPROVAL_OPERATIONS}}

## コマンド・Git・設計方針
- **3階層検証ゲート（すべて Fail-Fast 順）:**
  - `check:harness`（実装中・`pre-commit`）: `node scripts/check-harness.mjs`（部分再実行: `--only=<stage>`）
  - `verify:task`（通常タスク完了前）: `check:harness` → {{STATIC_CHECK_CMD}} → {{SLICE_UNIT_TEST_CMD}} → {{SLICE_E2E_AND_SMOKE_CMD}}
  - `verify:full`（機能完成・共有領域/認証/レイアウト変更・CI）: `check:harness` → {{STATIC_CHECK_CMD}} → {{FULL_UNIT_TEST_CMD}} → `test:e2e` → `audit:modern-web`
- **許可ローカルDBコマンド:** {{ALLOWED_LOCAL_DB_COMMANDS}}
- **Git運用:** {{GIT_POLICY}}
- **エラー形式・固有方針:** {{ERROR_FORMAT_AND_PROJECT_POLICY}}
