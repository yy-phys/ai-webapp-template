# プロジェクト初回ブートストラップ手順（実行完了時に本ファイルを削除すること）

このリポジトリは個人開発Webアプリ用のテンプレートから作成されました（補助スクリプト用にNode.js利用可）。
現在は **未初期化状態** です。以下の手順を順番に実行し、完了時に本ファイル（`BOOTSTRAP.md`）を削除してください。

> **このフェーズでの編集権限**
> - 編集許可: `.ai-rules/10-project-immutable.md`、`harness.config.json`、`.github/workflows/ci.yml`、`docs/PRODUCT_SPEC.md`、`README.md`、`.mwgrc`、および削除対象の `BOOTSTRAP.md`（生成物 `AGENTS.md` はスクリプト経由で生成）
> - 編集禁止: `.ai-rules/00-core-immutable.md`、`scripts/sync-ai-rules.mjs`、`scripts/check-harness.mjs`、`.githooks/pre-commit`、`docs/AI_DEV_PLAYBOOK.md`

---

## ステップ1-A: 開発内容と制約の確定（技術選定はまだ行わない）
ファイル編集や技術提案の前に、以下の未確定事項を最小限の質問で人間へ確認し確定させること。
1. **作りたいWebアプリの概要**（何を実現するか・主な利用シーン）
2. **想定する利用端末・対応ブラウザ方針**（PC/モバイル比率、保守的〜最新機能の積極採用までの許容ライン）
3. **開発・運用上の制約や希望**（得意/避けたい技術、コスト上限、ホスティング方針、Git運用の希望など。特になければ「お任せ」）
4. **利用中のAIエージェント名**

## ステップ1-B: 要件からのゼロベース最適提案と合意
ステップ1-Aの確定内容から、特定の流行や先入観に引きずられずゼロベースで最適な構成を設計し、以下の粒度で提示して人間の合意を得ること。
1. **技術スタック全体（推奨案 ＋ 代替案1つ）:** 言語・フレームワーク・スタイリング・データ永続化・依存管理ツールの一式を、トレードオフ（開発速度・保守性・コスト・学習コスト）付きで2案比較提示する。
2. **推奨案ベースの構成詳細（各1案・簡潔に）:**
   - **ディレクトリ・境界設計:** 選定フレームワークの標準慣習（Idiomaticな構成）に沿ったスライス配置先、Public API、共有ドメイン領域、共有UI・デザイントークン領域、共有UIカタログ、編集禁止領域
   - **Web標準・UIガードレール:** Baseline ターゲット、`modern-web-guidance` の導入方法と `set-baseline` 値、Linterによる生HTML要素・任意値ハードコード抑止の具体ルール
   - **テスト・E2E構成:** 単体/結合および実ブラウザE2Eツール、配置先、スモーク/全件の実行区分、テスト環境分離（テスト用DB・ローカルサーバ自動起動・失敗時トレース保存）
   - **コマンド・運用規定:** 3階層検証ゲート（`check:harness` / `verify:task` / `verify:full`）、許可ローカルDBコマンド、Git運用、共通エラー形式、事前承認が必要な操作
   - **CI実行設定（GitHub Actions）:** 使用するNodeバージョン、マニフェストファイル名、CI上の依存インストール・E2Eブラウザ導入・`verify:full` 実行コマンド、失敗時E2Eアーティファクト出力パス
   - ※DB不要など該当しない項目は「該当なし」と明記する。

## ステップ2: テンプレートの穴埋めと `README.md` の全面書き換え
合意内容を以下5ファイルへ反映すること。
- **`.ai-rules/10-project-immutable.md`:** `<!-- INIT_REQUIRED -->` とすべての `{{...}}` を確定値で置換する。「適切に〜」等の抽象表現を残さず、必ず**実パス・実CLIコマンド・具体Linterルール**で埋めること。
- **`harness.config.json`:** `"_initRequired": true` を削除し、すべての `{{...}}` を確定した実パス・パターンへ置換すること（該当しない項目は `enabled: false` または `null` に設定）。
- **`.github/workflows/ci.yml`:** `# INIT_REQUIRED` を削除し、すべての `{{...}}` を確定したNodeバージョン・実コマンド・実パスへ置換すること（選定スタックが追加ランタイムやDBサービスコンテナ・キャッシュ設定を要する場合は `verify-full` ジョブへ追記してよい）。
- **`docs/PRODUCT_SPEC.md`:** `<!-- INIT_REQUIRED -->` とすべての `{{...}}` をステップ1-Aの概要で埋めること（技術スタック・開発規約はここへ書かない）。
- **`README.md`（全面書き換え）:** テンプレート用の説明と `<!-- INIT_REQUIRED -->` をすべて削除し、ステップ1-A/1-Bの確定内容をもとに開発対象Webアプリ向けの説明書初版（アプリ概要・対象ユーザー/利用シーン・採用技術スタック・今後のセットアップ/検証コマンド予定）へ書き換えること。

## ステップ3: 基盤初期化・自己削除・動作確認
以下を順に実行すること。
1. `chmod +x .githooks/pre-commit && git config core.hooksPath .githooks` を実行する。
2. **Modern Web Guidance のセットアップ:**
   - 確定したエージェント向けの方法で `modern-web-guidance` スキルを導入する（対話操作が必要で自律完了できない場合は中断せず、人間が実行すべきコマンドを報告へ明記する）。
   - `npx modern-web-guidance@latest set-baseline <確定値>` を実行し、`.mwgrc` を確認する。
3. **`BOOTSTRAP.md`（本ファイル）を削除する。**
4. `node scripts/sync-ai-rules.mjs` を実行して `AGENTS.md` を生成する。
5. `node scripts/check-harness.mjs` を実行し、終了コード `0` を確認する（ルール同期・プレースホルダ残存・`BOOTSTRAP.md` 残存・`README.md` 未書き換え/空・`harness.config.json`・`.github/workflows/ci.yml` の整合を一括検証。未作成の `src/` 等は `[SKIP]` となる）。

## ステップ4: 完了報告と停止
- 確定した設計概要、更新・生成・削除したファイル一覧、およびステップ3の検証結果を報告すること。
- 次の工程へ進む前に、人間へ差分確認と初回ブートストラップコミット（`git add -A && git commit -m "chore: bootstrap ai-driven development setup"`）の実行を促すこと（このコミット完了後に `.ai-rules/10-project-immutable.md`・`harness.config.json`・`.github/workflows/ci.yml` の変更ロックが有効になる）。
- 次のスキャフォールディング工程では機能実装に入る前に **(1) アプリ本体初期化 (2) 標準スクリプト登録（`prepare`, `sync:ai-rules`, `check:ai-rules`, `check:harness`, `verify:task`, `verify:full`, `audit:modern-web`, `update:modern-web`, `test:e2e`, `test:e2e:smoke`）とUIガードレール用Linter設定 (3) E2Eテスト基盤の導入・初期スモークテストおよびCI（`harness` → `verify-full`）の疎通確認 (4) `README.md` のセットアップ・起動・テスト手順を実際のコマンドへ更新** を行う計画であることを確認して停止すること。
- 以降は生成された `AGENTS.md` および `docs/AI_DEV_PLAYBOOK.md` に厳密に従って開発を進めること。
