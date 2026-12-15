<!-- INIT_REQUIRED -->
# AI-Driven Web App Template

言語・フレームワーク非依存（薄い汎用コア＋スタックネイティブ拡張）・軽量 SDD・実ブラウザ E2E・単一ランナー検証を備え、個人・小規模から業務中規模まで精度を落とさず段階拡張できる Web アプリ向けテンプレートです。

> 本 `README.md` はテンプレート導入用の最小クイックスタートです。初回ブートストラップ完了時に**開発対象アプリ向けの説明書（概要・起動方法・検証コマンド）へ書き換え**られます。テンプレートの設計思想・構成詳細・ハーネス仕様・保守手順は [docs/TEMPLATE_GUIDE.md](docs/TEMPLATE_GUIDE.md) を参照してください。

---

## クイックスタート（3ステップ）

### 1. テンプレートからリポジトリを作成してクローン
GitHub の **「Use this template」→「Create a new repository」** から新規リポジトリを作成し、クローンします。

```bash
git clone git@github.com:<your-name>/<new-app>.git
cd <new-app>
```

> 直接このテンプレートをクローンした場合は `rm -rf .git && git init -b main` で履歴を初期化してから進めてください。

### 2. AIエージェントに初回ブートストラップ〜スキャフォールディングを依頼
クローンしたリポジトリを AI エージェントで開き、最初のプロンプトで次を指示します。

```text
BOOTSTRAP.md を読み込み、手順に沿って初回設定とアプリ土台のスキャフォールディングを進めてください。
```

最小限の確認と1回の構成合意を経て、設定ファイルの確定・Gitフック有効化・`AGENTS.md` 生成・アプリ土台とE2E基盤の初期化までを一貫して進められます（`AGENTS.md` を自動読み込みしないエージェントでは、ルートに `@AGENTS.md` を参照する入口ファイルを1行追加してください）。

### 3. 差分を確認して初回コミット＆開発開始
AI の完了報告と `git diff` を確認し、問題なければコミット＆push して機能開発を開始します。

```bash
git status
git diff
git add -A && git commit -m "chore: bootstrap and scaffold web app"
git push -u origin main
```

---

## テンプレート保守・詳細ドキュメント
- 動作前提: Node.js 20+ および POSIX シェル環境（macOS / Linux / WSL / Git Bash）
- 設計思想・ファイル構成・ハーネス仕様・保守手順: [docs/TEMPLATE_GUIDE.md](docs/TEMPLATE_GUIDE.md)
- AI開発の標準実行手順: [docs/AI_DEV_PLAYBOOK.md](docs/AI_DEV_PLAYBOOK.md)
- ハーネス自己テスト実行: `node --test scripts/check-harness.test.mjs`
