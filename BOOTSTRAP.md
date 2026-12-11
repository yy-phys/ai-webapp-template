# プロジェクト初回ブートストラップ手順（完了時に本ファイルを削除）

このリポジトリはフレームワーク非依存（JS/TS標準対応）の Web アプリ開発テンプレートから作成されました（補助スクリプト用に Node.js 20+ および POSIX シェル環境〔macOS / Linux / WSL / Git Bash〕を利用）。
以下の手順で **初期設定 → 基盤初期化 → アプリ土台スキャフォールディング** までを一貫して進め、完了時に本ファイル（`BOOTSTRAP.md`）を削除してください。

> **このフェーズでの編集権限と冪等性原則**
> - **編集許可:** Project Configuration（`.ai-rules/10-project-config.md`・`harness.config.json`・`.github/workflows/ci.yml`・`scripts/project-checks/*`）、`docs/PRODUCT_SPEC.md`、`README.md`、`.mwgrc`、必要時のAIエージェント別入口ファイル（例: `CLAUDE.md`）、スキャフォールディング成果物、および削除対象の `BOOTSTRAP.md`（`AGENTS.md` はスクリプト経由で生成）
> - **編集禁止（Core Rules）:** `.ai-rules/00-core-immutable.md`、`scripts/sync-ai-rules.mjs`、`scripts/check-harness.mjs`、`scripts/check-harness.test.mjs`、`scripts/verify-task.mjs`、`scripts/verify-full.mjs`、`.githooks/pre-commit`、`docs/AI_DEV_PLAYBOOK.md`
> - **冪等性:** 途中中断からの再実行や部分適用に備え、**既に確定済みの設定・既存のユーザー実装（`src/`・`package.json`・アプリ固有の `README.md` や `docs/PRODUCT_SPEC.md` 等）は上書き破壊しないこと**。未初期化マーカー（`INIT_REQUIRED` / `_initRequired`）や未置換プレースホルダ（`{{...}}`）が残る箇所のみ補完・更新する。

---

## ステップ1: 最小ヒアリングと構成合意（原則1往復で確定）
ファイル編集の前に、以下を確認する（ユーザーが初期プロンプトで既に回答済みなら再質問しない）。
1. **作りたいWebアプリの概要**（何を実現するか・主な利用シーン）
2. **制約や希望**（対応端末・希望/避けたい技術・ホスティング・使用AIエージェント名。特になければ「お任せ」）

確定内容に基づき、以下を簡潔に提示して合意を得る：
- **技術スタックとディレクトリ構成:**
  - 要件起点で最適な構成（必要時のみ代替1案）を簡潔に提示して合意を得る。特別な指定がない一般的な個人開発・デモ Web アプリでは、実績ある軽量スタック（例：TypeScript ベースのフロント＋必要に応じて軽量 API / 組み込み DB＋実ブラウザ E2E、フルスタック時は2口 Public API `["index.ts", "server.ts"]`）を推奨案として1案提示し、選定の手間を省く。
- **合意に含める確定項目（該当しない項目は `該当なし` / `null`）:**
  - ディレクトリ・境界（スライス配置先、`boundary.publicApiFiles`、共有ドメイン・共有UI・UIカタログ、共有UIから遮断する非UI共有領域 `boundary.sharedUiForbiddenDirs`。`boundary` 走査範囲と整合させるため、Next.js App Router 等を含めアプリコードは `src/` 配下への集約を標準推奨）
  - Web標準・UIガードレール（Baseline ターゲット〔許容値: `widely` / `newly` / `limited` / 4桁年号 `YYYY`〕、Web標準ガイド／監査ツール〔推奨デフォルト: `modern-web-guidance`・`audit:modern-web`、閉域・不要時は `該当なし` / `null`〕、基礎HTML要素禁止・トークン強制Linter）
  - テスト・E2E構成（単体/結合・実ブラウザE2Eツール、E2E共通監視ヘルパー、`sdd.e2eExemptSlices`、テスト環境分離）
  - 検証ランナー定義（`harness.config.json` の `verify.task` / `verify.full` 実コマンド〔`{slice}` プレースホルダ含む。クロスプラットフォーム互換性のため `FOO=1 cmd` 等の POSIX 固有構文は避ける〕、共有層・認証・主要設定ファイル以外に追加で `verify:full` へ昇格させる `verify.fullTriggerPaths`〔ファイルまたはディレクトリの前方一致パス指定・glob非対応〕）
  - CI設定・エージェント入口（Nodeバージョン、マニフェスト、インストール・E2Eブラウザ導入・`verify:full`・失敗時アーティファクト、`AGENTS.md` を自動読み込みしないエージェント使用時の入口ファイル〔例: `CLAUDE.md`〕要否）

---

## ステップ2: 設定確定・基盤初期化（冪等）
合意内容を以下5ファイルへ反映する（既に初期化済み・ユーザー編集済みの箇所は保持する）。
1. **`.ai-rules/10-project-config.md`:** `<!-- INIT_REQUIRED -->` と全 `{{...}}` を実パス・実CLIコマンド・具体Linterルールへ置換する。
2. **`harness.config.json`:** `"_initRequired": true` を削除し、全 `{{...}}` を確定値へ置換する（`boundary.publicApiFiles`・`boundary.sharedUiForbiddenDirs`・`sdd.e2eExemptSlices`・`verify.fullTriggerPaths`・`verify.task`・`verify.full` を含む。不要ステップや非JSONマニフェスト不使用時は `null`）。
3. **`.github/workflows/ci.yml`:** `# INIT_REQUIRED` を削除し、全 `{{...}}` を確定値へ置換する。
4. **`docs/PRODUCT_SPEC.md`:** `<!-- INIT_REQUIRED -->` と全 `{{...}}` をアプリ概要で埋める（技術規約は書かない）。
5. **`README.md`:** まだ `<!-- INIT_REQUIRED -->` が残っている場合のみ、テンプレート案内を削除して開発対象アプリ向けの説明書初版（アプリ概要・技術スタック・起動/検証コマンド）へ書き換える。

続けて基盤初期化を順に実行する：
1. `chmod +x .githooks/pre-commit && git config core.hooksPath .githooks`
2. **Web標準ガイド／監査ツールのセットアップ（有効時のみ）:** `modern-web-guidance` を採用する場合は `npx modern-web-guidance@latest set-baseline <確定値>`（許容値: `widely` / `newly` / `limited` / `YYYY`）を実行し `.mwgrc` を確認する（エージェントへのスキル導入等で対話が必要な場合は中断せず、人間が実行すべきコマンドを完了報告へ明記する。オプトアウト時はスキップし `harness.config.json` の `verify.full` 該当ステップを `null` にする）。
3. `BOOTSTRAP.md`（本ファイル）を削除する。
4. `node scripts/sync-ai-rules.mjs` を実行して `AGENTS.md` を生成する。`AGENTS.md` を自動読み込みしない AI エージェント（例: Claude Code における `CLAUDE.md`）を利用する場合は、未作成のときに限り `@AGENTS.md` を参照する1行の入口ファイルを作成する。
5. `node scripts/check-harness.mjs` と `node --test scripts/check-harness.test.mjs` を実行し、終了コード `0` を確認する。

---

## ステップ3: アプリ土台スキャフォールディング（連続実行）
Project Configuration はロックされていないため、人間から「設定確定だけで一度停止してほしい」と指示がない限り、**そのまま連続して `docs/AI_DEV_PLAYBOOK.md` 第2章（Scaffolding Standard Requirements）を実施**する。
- アプリ初期化と2口 Public API 構成
- 標準スクリプト登録（`verify:task` → `node scripts/verify-task.mjs`、`verify:full` → `node scripts/verify-full.mjs` 等）と UIガードレール Linter 設定
- E2E共通監視ヘルパー（4xx明示除外・横はみ出し検知・状態リセット）＋初期スモークE2Eの疎通確認
- `README.md` の起動・テストコマンドを実コマンドへ最終同期し、`node scripts/verify-full.mjs` の通過を確認
- 立ち上げ・疎通確認中に踏んだ環境・ビルド・ツール・E2E の再現性ある罠があれば、`.ai-rules/20-project-mutable.md` へ初回記録し `node scripts/sync-ai-rules.mjs` で同期する

---

## ステップ4: 完了報告と初回コミット案内
- 確定した設計概要、更新・生成・削除したファイル一覧、起動方法、および全検証コマンド（`check:harness`・自己テスト・`verify:full`）の結果を報告する。
- 人間へ差分確認と初回コミット（`git add -A && git commit -m "chore: bootstrap and scaffold web app"`）を促して停止する（初回コミットを済ませることで、以降の機能開発で `verify:task --changed` による変更スライス単位の高速検証が機能する）。
- 以降は生成された `AGENTS.md` および `docs/AI_DEV_PLAYBOOK.md` に従って機能開発を進める。
