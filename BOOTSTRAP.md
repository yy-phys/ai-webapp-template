# プロジェクト初回ブートストラップ手順（完了時に本ファイルを削除）

このリポジトリは**言語・フレームワーク非依存（薄い汎用コア＋スタックネイティブ拡張）**の Web アプリ開発テンプレートから作成されました（補助スクリプト用に Node.js 20+ および POSIX シェル環境〔macOS / Linux / WSL / Git Bash〕を利用）。
以下の手順で **初期設定 → 基盤初期化 → アプリ土台スキャフォールディング** までを一貫して進め、ステップ2の完了時点で本ファイル（`BOOTSTRAP.md`）を削除してください。

> **このフェーズでの編集権限と冪等性原則**
> - **編集許可:** Project Configuration（`.ai-rules/10-project-config.md`・`harness.config.json`・`.github/workflows/ci.yml`・`scripts/project-checks/*`）、`docs/PRODUCT_SPEC.md`、`DESIGN.md`、`README.md`、`.mwgrc`、必要時のAIエージェント別入口ファイル（例: `CLAUDE.md`）、スキャフォールディング成果物、および削除対象の `BOOTSTRAP.md`（`AGENTS.md` はスクリプト経由で生成）
> - **編集禁止（Core Rules）:** `.ai-rules/00-core-immutable.md`、`scripts/sync-ai-rules.mjs`、`scripts/check-harness.mjs`、`scripts/check-harness.test.mjs`、`scripts/verify-task.mjs`、`scripts/verify-full.mjs`、`.githooks/pre-commit`、`docs/AI_DEV_PLAYBOOK.md`
> - **冪等性:** 途中中断からの再実行や部分適用に備え、**既に確定済みの設定・既存のユーザー実装（`src/`・マニフェスト・アプリ固有の `README.md` や `docs/PRODUCT_SPEC.md` 等）は上書き破壊しないこと**。未初期化マーカー（`INIT_REQUIRED` / `_initRequired`）や未置換プレースホルダ（`{{...}}`）が残る箇所のみ補完・更新する。

---

## ステップ1: 最小ヒアリングと構成合意（原則1往復で確定）
ファイル編集の前に、以下を確認する（ユーザーが初期プロンプトで既に回答済みなら再質問しない）。
1. **作りたいWebアプリの概要**（何を実現するか・主な利用シーン）
2. **制約や希望**（対応端末・希望/避けたい言語や技術・ホスティング・使用AIエージェント名。特になければ「お任せ」）

確定内容に基づき、以下を簡潔に提示して合意を得る：
- **技術スタックとディレクトリ構成:**
  - 要件起点で最適な構成（必要時のみ代替1案）を簡潔に提示して合意を得る。特別な指定がない一般的な個人開発・デモ Web アプリでは、実績ある軽量スタックを推奨案として1案提示し、選定の手間を省く。
- **合意に含める確定項目（該当しない項目は `該当なし` / `null`）:**
  - ディレクトリ・境界・言語ネイティブ強制機構（スライス配置先、`boundary.publicApiFiles`、共有ドメイン・共有UI・UIカタログ。境界分離や静的品質は正規表現スクリプトを増やさず**言語ネイティブ機構**を第一選択とする：例として Rust なら Cargo Workspace のクレート分離＋`clippy -D warnings`、TypeScript なら ESLint `boundaries`/`no-restricted-imports`＋`server-only`＋型チェック）
  - 認可・テナント境界ガード（単一ユーザー／認証なしアプリでは `該当なし`。RBAC・認証必須・マルチテナントの業務アプリでは「サーバー入口での認可/テナントコンテキスト強制ラッパー」と、未適用ハンドラや `tenantId` 条件漏れを機械検知する言語ネイティブ検査または `scripts/project-checks/*`〔`customChecks`〕を初期構築対象に含める）
  - Web標準・デザイン・UIガードレール（`DESIGN.md` のデザイン方針〔特段の指定がなければアプリの性格に合う方向性（業務管理/SaaS 向けの明快な白ベース階層・高密度ツール向けの1px境界線・読み物/ナレッジ向けのエディトリアル等）を1案提案して確定。ユーザーが既存の `DESIGN.md` リファレンスを指定・配置した場合は構造とリズムを活かしつつブランド模倣にならないよう色・文言を自アプリ向けに調整して採用〕、Baseline ターゲット〔許容値: `widely` / `newly` / `limited` / 4桁年号 `YYYY`〕、Web標準ガイド／監査ツール〔推奨デフォルト: `modern-web-guidance` の実装前 `search`/`retrieve` 参照を主とし、CLI の `legacy-scan`（スクリプト例: `audit:modern-web`）は CSS/JS 補助監査として位置づける。ERB/Jinja/Askama 等の SSR テンプレートはスキャン対象外。オフライン耐性のため `devDependencies` 固定やキャッシュ優先・CI 実行を検討し、閉域・不要時は `該当なし` / `null`〕、可視コントロールの生HTML要素禁止・トークン強制 Linter または `project-checks`〔`<input type="hidden">` 等の非可視要素は除外〕、外部アセット／CDN 許可ポリシー〔本番CSP・サプライチェーン方針に合わせ「外部CDN禁止・ローカル同梱のみ」等を明記〕）
  - テスト・E2E構成（単体/実DB結合・実ブラウザE2Eツール、`sdd.unitTestRegex`〔例: TS は `\\.(test|spec)\\.(ts|tsx|js|jsx)$`、Rust は `_test\\.rs$`、Go は `_test\\.go$`、Ruby は `_(?:test|spec)\\.rb$`、Python は `^test_.*\\.py$`〕、`sdd.e2eTestRegex` / `e2eHygiene.fileRegex`〔Playwright TS のほか `pytest-playwright` の `_e2e\\.py$` 等にも対応〕、E2E共通監視ヘルパー、`sdd.e2eExemptSlices`、仕様⇔テストID双方向トレース `trace.enabled`〔複雑な業務ルール・中規模開発では `true` 推奨、軽量小規模では `false`〕、テスト用DB分離／並列度）
  - 検証ランナー定義（`harness.config.json` の `verify.task` / `verify.full` 実コマンド〔`{slice}` プレースホルダ含む。クロスプラットフォーム互換性のため `FOO=1 cmd` 等の POSIX 固有構文は避ける〕、共有層・認証・主要マニフェスト/設定ファイル以外に追加で `verify:full` へ昇格させる `verify.fullTriggerPaths`〔ファイルまたはディレクトリの前方一致パス指定・glob非対応〕）
  - CI設定・エージェント入口（Nodeバージョン・対象言語ツールチェーン、マニフェスト、インストール・E2Eブラウザ導入・`verify:full`・失敗時アーティファクト、`AGENTS.md` を自動読み込みしないエージェント使用時の入口ファイル〔例: `CLAUDE.md`〕要否）

---

## ステップ2: 設定確定・基盤初期化（冪等）
合意内容を以下6ファイルへ反映する（既に初期化済み・ユーザー編集済みの箇所は保持する）。
1. **`.ai-rules/10-project-config.md`:** `<!-- INIT_REQUIRED -->` と全 `{{...}}` を実パス・実CLIコマンド・具体ガードレールへ置換する。
2. **`harness.config.json`:** `"_initRequired": true` を削除し、全 `{{...}}` を確定値へ置換する（`boundary`・`sdd.unitTestRegex`・`sdd.e2eExemptSlices`・`verify.fullTriggerPaths`・`verify.task`・`verify.full` を含む。不要ステップは `null`）。
3. **`.github/workflows/ci.yml`:** `# INIT_REQUIRED` を削除し、全 `{{...}}` を確定値へ置換する。
4. **`docs/PRODUCT_SPEC.md`:** `<!-- INIT_REQUIRED -->` と全 `{{...}}` をアプリ概要で埋める（技術規約は書かない）。
5. **`DESIGN.md`:** まだ `<!-- INIT_REQUIRED -->` が残っている場合は全 `{{...}}` を確定したデザイン方針（7セクション：トーン・カラー役割・タイポ＆余白・奥行き・主要コンポーネント・レスポンシブ・Do/Don't）で埋める（ユーザーが持ち込んだ `DESIGN.md` が既にある場合は上書き破壊せず自アプリ向け調整のみ行い、UIを持たない純粋APIアプリ時は「UIなし・対象外」と明記）。
6. **`README.md`:** まだ `<!-- INIT_REQUIRED -->` が残っている場合のみ、テンプレート案内を削除して開発対象アプリ向けの説明書初版（アプリ概要・技術スタック・起動/検証コマンド）へ書き換える（ローカル絶対パス `file://` 等は書かない）。

続けて基盤初期化を順に実行する：
1. `chmod +x .githooks/pre-commit && git config core.hooksPath .githooks`
2. **Web標準ガイド／監査ツールのセットアップ（有効時のみ）:** `modern-web-guidance` を採用する場合は `npx modern-web-guidance@latest set-baseline <確定値>`（許容値: `widely` / `newly` / `limited` / `YYYY`）を実行し `.mwgrc` を確認する（エージェントへのスキル導入等で対話が必要な場合は中断せず、人間が実行すべきコマンドを完了報告へ明記する。オプトアウト時はスキップし `harness.config.json` の `verify.full` 該当ステップを `null` にする）。
3. `BOOTSTRAP.md`（本ファイル）を削除する（`check-harness.test.mjs` は `_initRequired` 削除と `BOOTSTRAP.md` 削除の一致を検証するため、必ずこのタイミングで削除する）。
4. `node scripts/sync-ai-rules.mjs` を実行して `AGENTS.md` を生成する。`AGENTS.md` を自動読み込みしない AI エージェント（例: Claude Code における `CLAUDE.md`）を利用する場合は、未作成のときに限り `@AGENTS.md` を参照する1行の入口ファイルを作成する。
5. `node scripts/check-harness.mjs` と `node --test scripts/check-harness.test.mjs` を実行し、終了コード `0` を確認する。

---

## ステップ3: アプリ土台スキャフォールディング（連続実行）
Project Configuration はロックされていないため、人間から「設定確定だけで一度停止してほしい」と指示がない限り、**そのまま連続して以下の初回スキャフォールディング標準要件を実施**し、機能実装前に CI（`harness` → `verify-full`）相当の疎通を確認する（認証・DB・RBAC を含む中規模構成で作業量が多い場合は、ステップ2完了時点で一度区切ってコミットしてから本ステップへ進んでもよい）。
1. **アプリ初期化・境界構成・`/healthz`・環境変数ひな形:** 選定言語のネイティブ機構（Rust なら Cargo Workspace＋Clippy、TS なら ESLint/Biome＋2口 Public API `index.ts` / `server.ts` 等）で境界と静的品質を強制できる土台を作る。あわせて起動待機・疎通確認用の **`GET /healthz`（`200 OK`）** を標準実装し、環境変数を使う場合は `.env` を読まずに構成を共有できるよう `.env.example`（およびテスト用DB接続方針）を作成する。
2. **標準スクリプトと単一ランナー登録:** `package.json`（または Makefile / タスクランナー）へ `sync:ai-rules`, `check:ai-rules`, `check:harness`, `verify:task`（`node scripts/verify-task.mjs`）, `verify:full`（`node scripts/verify-full.mjs`）, `test:e2e`, `test:e2e:smoke`（および Web 標準監査有効時は `audit:modern-web` 等）を登録し、`harness.config.json` の `verify.task` / `verify.full` を実コマンドで確定させる（多重ネスト回避）。
3. **UIガードレール・現場拡張チェック・高速結合テスト基盤:**
   - 可視の基礎インタラクティブ要素（`<input type="hidden">` 等の非可視配線要素は除く）の生HTML直書き禁止とデザイントークン強制ルールを設定する。
   - コンパイラ／標準 Linter が見ない層（テンプレート・CSSトークン・認可ラッパー等）に `scripts/project-checks/*` を作成して `harness.config.json` の `customChecks` へ登録する場合は、**サイレントな壊れを防ぐため最小の単体テスト（1〜2件）を併設する**。なお Rails（`db/migrate/*.rb`）・Alembic・Django 等のコード系 ORM マイグレーションを採用する場合は、コアの `migration-safety`（`.sql` 専用）がスキップされるため、言語ネイティブ機構（例: `strong_migrations`）または `scripts/project-checks/*` で破壊的操作（`drop_table` / `remove_column` / `op.drop_table` / `op.drop_column` 等）を Fail-Closed 検知する。
   - DB・API・認証を持つアプリでは、内部モックなしで数十秒以内に決定的実行できる実DB結合テスト共通基盤（インメモリDB／テスト用DB分離・外部API境界のみのスタブ方針）を用意する。
4. **E2E共通基盤と初期スモークE2E:** 選定スタックに適した軽量ヘルパーと実行設定を用意し、以下要件を満たす。
   - **エラー監視・実行時アクセシビリティ監査:** 未処理例外・意図しないコンソールエラー・5xx 応答を失敗検知（異常系検証の 4xx ログのみ明示除外可）しつつ、`@axe-core/playwright` 等による実行時アクセシビリティ監査（critical / serious 0件）を共通ヘルパーに組み込む。
   - **状態独立と並列耐性:** テスト間で状態（DB・クライアントストレージ等）を独立させる。SQLite 等の単一ファイル DB を共有する構成では、件数アサーション等の並列競合を防ぐため **初期設定を `workers: 1` とするかテストごとの DB 分離**を徹底する。
   - **開発環境との非干渉:** 開発サーバと衝突せず再現性高く配信できる実行環境（ビルド済み配信や別ポート等）を設定し、起動待機には `GET /healthz` を利用する。テストDB初期化・シード・専用ポート・非同期ジョブのインライン化等をまとめた起動ラッパー（例: `bin/e2e-server` / `scripts/start-e2e-server.mjs`）を 1 ファイル置くとクロスプラットフォームで安定する。
   - **初期スモークE2E:** アプリシェル（主要ランドマーク・可視コントロール操作・Desktop/Mobile 横はみ出し・`@axe-core/playwright` 監査）に加え、基礎セキュリティヘッダ（`X-Content-Type-Options: nosniff`・`X-Frame-Options` または CSP `frame-ancestors`、認証あり時は Cookie の `HttpOnly` / `SameSite`）を検証する。
5. **最終同期と初回検証:** `README.md` の起動・検証コマンドを実コマンドへ同期する。立ち上げ中に踏んだ再現性ある罠があれば `.ai-rules/20-project-mutable.md` へ記録して `node scripts/sync-ai-rules.mjs` を実行し、`node scripts/verify-full.mjs` の通過を確認する。

---

## ステップ4: 完了報告と初回コミット案内
- 確定した設計概要、更新・生成・削除したファイル一覧、起動方法、および全検証コマンド（`check:harness`・自己テスト・`verify:full`）の結果を報告する。
- 人間へ差分確認と初回コミット（`git add -A && git commit -m "chore: bootstrap and scaffold web app"`）を促して停止する（初回コミットを済ませることで、以降の機能開発で `verify:task --changed` による変更スライス単位の高速検証が機能する）。あわせて GitHub リポジトリ設定での Rulesets（ブランチ保護）および `.github/CODEOWNERS` 有効化（詳細は `docs/TEMPLATE_GUIDE.md` 第6章）を案内する。
- 以降は生成された `AGENTS.md` および `docs/AI_DEV_PLAYBOOK.md` に従って機能開発を進める。
