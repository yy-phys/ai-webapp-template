<!-- INIT_REQUIRED -->
# プロジェクト設定（Project Configuration）

> 本ファイルはプロジェクト固有の確定設定を定義する。変更時は `00` の規定に従い「変更理由・影響範囲・ロールバック方針」を合意のうえ更新し、`node scripts/sync-ai-rules.mjs` で `AGENTS.md` へ同期する。

## 環境・依存
- **技術スタック:** {{TECH_STACK}}
- **使用AIエージェント:** {{AI_AGENT}}
- **依存管理・タスクランナー:** {{PACKAGE_MANAGER_AND_PINNED_VERSIONS}}

## ディレクトリ・境界・仕様
- **スライス配置先:** {{SLICE_DIR}}
- **Public API（`harness.config.json` の `boundary.publicApiFiles` と一致）:** {{PUBLIC_API_RULE}}
- **共有ドメイン領域:** {{SHARED_DOMAIN_DIR}}
- **共有UI・デザイントークン領域:** {{SHARED_UI_AND_THEME_DIR}}
- **共有UIカタログ:** {{SHARED_UI_CATALOG_PATH}}
- **編集禁止領域:** {{READONLY_PATHS}}

## Web標準・UIガードレール
- **Baselineターゲット:** This project's Baseline target is {{BASELINE_TARGET}}.
- **UIガードレール（基礎HTML要素禁止・トークン強制）:** {{UI_GUARDRAIL_LINTER_RULES}}
- **モダンWeb監査コマンド:** `audit:modern-web`（`legacy-scan` を `verify:full` で実行。意図的に維持する箇所のみ理由を記録）

## テスト・E2E構成
- **テスト・E2Eツールと配置先:** {{TEST_AND_E2E_TOOLS_AND_PATHS}}
- **E2E共通監視ヘルパー:** {{E2E_COMMON_HELPER_PATH_AND_POLICY}}
- **E2E除外スライス（UIなし純粋ドメイン/API専用のみ）:** {{E2E_EXEMPT_SLICES_OR_NONE}}
- **テスト環境分離・デバッグ（テスト用DB・ローカルサーバ自動起動・トレース保存・10スライス超時の並列化方針）:** {{E2E_ENV_ISOLATION_AND_TRACE_POLICY}}

## 検証コマンド（単一Nodeプロセス直列ランナー）
- `check:harness`: `node scripts/check-harness.mjs`（部分再実行: `--only=<stage>`、全件: `--all`）
- `verify:task`: `node scripts/verify-task.mjs [slice | --changed]`（`harness.config.json` の `verify.task` を直列実行。`--changed` は `git diff` から変更スライスを自動特定し、共有領域・認証・設定変更時は自動で `verify:full` へ昇格）
  - 静的検証: `{{STATIC_CHECK_CMD}}`
  - スライス単体/結合: `{{SLICE_UNIT_TEST_CMD}}`
  - スライスE2E＋スモーク: `{{SLICE_E2E_AND_SMOKE_CMD}}`
- `verify:full`: `node scripts/verify-full.mjs`（`harness.config.json` の `verify.full` を直列実行）
  - 全単体/結合: `{{FULL_UNIT_TEST_CMD}}`
  - 全E2E: `{{FULL_E2E_CMD}}`
  - モダンWeb監査: `{{AUDIT_MODERN_WEB_CMD}}`

## 運用・安全境界
- **事前承認が必要な操作:** {{PRE_APPROVAL_OPERATIONS}}
- **許可ローカルDBコマンド:** {{ALLOWED_LOCAL_DB_COMMANDS}}
- **Git運用:** {{GIT_POLICY}}
- **エラー形式・固有方針:** {{ERROR_FORMAT_AND_PROJECT_POLICY}}
