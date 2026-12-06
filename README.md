<!-- INIT_REQUIRED -->
# AI-Driven Web App Template

ゼロベース技術選定・軽量 SDD（仕様駆動）・設定駆動の軽量ハーネス・3階層検証ゲート・ローカル＆CI の二重保護を備えた、個人開発 Web アプリ向けテンプレートリポジトリです。

> 本 `README.md` はテンプレート利用者向けの案内です。新規プロジェクトの初回ブートストラップ（[BOOTSTRAP.md](BOOTSTRAP.md)）実行時に、開発対象アプリ向けの `README.md` へ全面書き換えされます。

---

## テンプレート構成

| パス | 役割 | ブートストラップ後の扱い |
| :--- | :--- | :--- |
| `BOOTSTRAP.md` | 初回ヒアリング・技術選定・穴埋め手順書 | 完了時に自己削除 |
| `.ai-rules/00-core-immutable.md` | AI駆動開発コア規約（SDD / 境界 / Web標準 / E2E / 安全境界） | 完全固定（編集禁止） |
| `.ai-rules/10-project-immutable.md` | プロジェクト固有の技術スタック・境界・3階層ゲート定義 | 初回のみ穴埋め → 以降ロック |
| `.ai-rules/20-project-mutable.md` | AI自律学習メモ（上限80行） | 必要時にAI更新 → `AGENTS.md` 同期 |
| `docs/PRODUCT_SPEC.md` | プロダクト全体地図（画面・データモデル・スライス一覧） | 初回穴埋め → 機能追加時に更新 |
| `docs/AI_DEV_PLAYBOOK.md` | AIの標準実行手順（Phase 1〜6）・SPEC/報告テンプレート | 完全固定（編集禁止） |
| `harness.config.json` | 境界・SDD・UIカタログ・E2E衛生の検証設定 | 初回のみ穴埋め → 以降ロック |
| `scripts/check-harness.mjs` | 6ステージ軽量ハーネス検証（Fail-Fast / `--only` / `[FIX]`） | 完全固定（編集禁止） |
| `scripts/sync-ai-rules.mjs` | `.ai-rules/` → `AGENTS.md` 同期＆未初期化/プレースホルダ検知 | 完全固定（編集禁止） |
| `.githooks/pre-commit` | Immutable ロック＆コミット前 `check-harness.mjs` 実行 | 完全固定（編集禁止） |
| `.github/workflows/ci.yml` | PR / `main` push 時の `harness` → `verify:full` CI | 初回のみ穴埋め → 以降ロック |
| `README.md` | 本ファイル（初回ブートストラップ時にアプリ説明書へ全面書き換え） | アプリ説明書として継続更新 |

---

## 初回クローン〜開発開始までの手順

### Step 1: テンプレートから新規リポジトリを作成してクローン

GitHub の **「Use this template」→「Create a new repository」** から新規リポジトリを作成し、クローンします。

```bash
git clone git@github.com:<your-name>/<new-app>.git
cd <new-app>
```

> 直接このテンプレートをクローンした場合は `rm -rf .git && git init -b main` で履歴を初期化してから進めてください。

---

### Step 2: AIエージェントに初回ブートストラップを実行させる

クローンしたリポジトリを AI エージェントで開き、最初のプロンプトで次を指示します。

```text
BOOTSTRAP.md を読み込み、ステップ1-A から順番に実行してください。
```

対話を通じて以下が自動進行します：
1. **ステップ1-A:** アプリ概要・対象端末/ブラウザ・制約・使用AIエージェントを確定
2. **ステップ1-B:** ゼロベースで技術スタック（推奨＋代替案）・ディレクトリ境界・UIガードレール・E2E・3階層コマンド・CI設定を合意
3. **ステップ2:** 以下5ファイルを確定内容で更新（`README.md` はアプリ向けへ全面書き換え）
   - `.ai-rules/10-project-immutable.md`
   - `harness.config.json`
   - `.github/workflows/ci.yml`
   - `docs/PRODUCT_SPEC.md`
   - `README.md`
4. **ステップ3:** Git フック有効化・`modern-web-guidance` 設定・`BOOTSTRAP.md` 削除・`AGENTS.md` 生成・`node scripts/check-harness.mjs` の疎通確認を実行して停止
   - ※ `modern-web-guidance` の対話セットアップが必要な場合のみ、報告されたコマンドを手動実行してください。

---

### Step 3: 差分確認＆初回ブートストラップコミット（ロック有効化）

AI の報告と変更内容を確認し、問題なければ初回コミット＆push を行います。

```bash
git status
git diff
git add -A && git commit -m "chore: bootstrap ai-driven development setup"
git push -u origin main
```

- `BOOTSTRAP.md` の削除（`D`）を含むこの初回コミットのみ、`10-project-immutable.md`・`harness.config.json`・`.github/workflows/ci.yml` の書き込みが許可され、**コミット完了と同時に以降の改ざんロックが自動有効化**されます。
- push 後、GitHub Actions で `Harness Check (Fail-Fast)` が成功、`Full Verification (verify:full)` が安全にスキップされることを確認できます。

---

### Step 4: GitHub 側のブランチ保護を設定（任意・推奨）

新規リポジトリの **Settings → Rules → Rulesets**（または Branch protection rules）で `main` ブランチに対し、以下を **Required status checks** に登録しておくとローカルフック迂回時も確実にブロックできます。
- `Harness Check (Fail-Fast)`
- `Full Verification (verify:full)`

---

### Step 5: スキャフォールディング工程

生成された `AGENTS.md` と `docs/AI_DEV_PLAYBOOK.md` に従い、AI にアプリ土台の構築を依頼します。

```text
AGENTS.md と docs/AI_DEV_PLAYBOOK.md に従い、スキャフォールディング工程を進めてください（アプリ初期化、標準スクリプトとUIガードレール用Linter設定、E2E基盤と初期スモークテストおよびCIの疎通確認、README.md のコマンド更新まで）。
```

> `AGENTS.md` を自動読み込みしないエージェント（例: Claude Code）を使う場合は、ルートに `@AGENTS.md` を参照する入口ファイル（例: `CLAUDE.md`）を1行追加してください。

---

### Step 6: 日常開発サイクル（3階層検証ゲート）

| ゲート | 実行タイミング | 検証内容 |
| :--- | :--- | :--- |
| `check:harness` | 実装中・`pre-commit` | 6ステージ軽量チェック（`rules` / `deps` / `boundary` / `sdd` / `ui-catalog` / `e2e-hygiene`）。部分再実行は `node scripts/check-harness.mjs --only=<stage>` |
| `verify:task` | 通常タスク完了前 | `check:harness` → 静的検証 → 変更スライス単体テスト → 変更スライスE2E＋スモーク |
| `verify:full` | 機能完成・共有領域/認証/レイアウト変更・CI | `check:harness` → 静的検証 → 全単体テスト → 全E2E → `audit:modern-web` |

---

## テンプレートリポジトリ保守時のメモ（人間向け）

テンプレート本体（`BOOTSTRAP.md` 残存状態）やロック対象ファイルを意図的に更新してコミットする場合は、`ALLOW_IMMUTABLE_EDIT=1` を付けて実行します。

```bash
git add -A && ALLOW_IMMUTABLE_EDIT=1 git commit -m "<commit message>"
```
