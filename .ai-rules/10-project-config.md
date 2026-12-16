<!-- INIT_REQUIRED -->
# プロジェクト設定（Project Configuration）

> 本ファイルはプロジェクト固有の確定設定を定義する。変更時は `00` の規定に従い「変更理由・影響範囲・ロールバック方針」を合意のうえ更新し、`node scripts/sync-ai-rules.mjs` で `AGENTS.md` へ同期する。

## 環境・依存
- **技術スタック:** {{TECH_STACK}}
- **使用AIエージェント:** {{AI_AGENT}}
- **依存管理・タスクランナー:** {{PACKAGE_MANAGER_AND_PINNED_VERSIONS}}

## ディレクトリ・境界・仕様
- **スライス配置先:** {{SLICE_DIR}}
- **Public API・境界強制方針（言語ネイティブ機構＋`boundary.publicApiFiles`）:** {{PUBLIC_API_AND_BOUNDARY_GUARD}}
- **共有ドメイン領域:** {{SHARED_DOMAIN_DIR}}
- **共有UI・デザイントークン領域:** {{SHARED_UI_AND_THEME_DIR}}
- **共有UIカタログ:** {{SHARED_UI_CATALOG_PATH}}
- **編集禁止領域:** {{READONLY_PATHS}}

## Web標準・UIガードレール
- **Baselineターゲット:** This project's Baseline target is {{BASELINE_TARGET}}.
- **Web標準ガイド・監査ポリシー（推奨デフォルト: `modern-web-guidance` の実装前 `search`/`retrieve` 参照＋任意で CSS/JS 向け `legacy-scan`〔スクリプト例: `audit:modern-web`〕、不要時は `該当なし`）:** {{WEB_STANDARDS_TOOLING_AND_AUDIT}}
- **UIガードレール（可視コントロールの生HTML禁止・トークン強制）:** {{UI_GUARDRAIL_LINTER_RULES}}
- **外部アセット / CDN ポリシー（例: 外部CDN禁止・ローカル同梱のみ / 許可ドメイン限定）:** {{EXTERNAL_ASSET_CDN_POLICY}}

## テスト・E2E構成
- **テスト・E2Eツールと配置先:** {{TEST_AND_E2E_TOOLS_AND_PATHS}}
- **E2E共通監視ヘルパー:** {{E2E_COMMON_HELPER_PATH_AND_POLICY}}
- **E2E除外スライス（UIなし純粋ドメイン/API専用のみ）:** {{E2E_EXEMPT_SLICES_OR_NONE}}
- **テスト環境分離・デバッグ（テスト用DB・ローカルサーバ自動起動・トレース保存・10スライス超時の並列化方針）:** {{E2E_ENV_ISOLATION_AND_TRACE_POLICY}}

## 検証コマンド（単一Nodeプロセス直列ランナー）
- 各ステップの実コマンドは `harness.config.json` の `verify` を唯一の真実とする（確認は `--dry-run`、変更面分類は `--review-surface`）。
- `check:harness`: `node scripts/check-harness.mjs`（部分: `--only=<stage>`、全件: `--all`）
- `verify:task`: `node scripts/verify-task.mjs [slice | --changed]` ／ `verify:full`: `node scripts/verify-full.mjs`

## 運用・安全境界
- **認可・テナント境界ガード（単一ユーザー時は `該当なし`）:** {{AUTH_AND_TENANT_GUARD_POLICY}}
- **事前承認が必要な操作:** {{PRE_APPROVAL_OPERATIONS}}
- **許可ローカルDBコマンド:** {{ALLOWED_LOCAL_DB_COMMANDS}}
- **Git運用:** {{GIT_POLICY}}
- **エラー形式・固有方針:** {{ERROR_FORMAT_AND_PROJECT_POLICY}}
