# AI Web App Template ガイド（思想・構成・保守）

本ドキュメントは、テンプレートリポジトリ自体の設計思想・ファイル構成・ハーネス仕様・保守手順をまとめたガイドです。開発対象アプリ固有の起動手順や概要はルートの `README.md`、日常のAIタスク実行手順は [docs/AI_DEV_PLAYBOOK.md](AI_DEV_PLAYBOOK.md) に分離しています。

---

## 1. 設計思想と適用範囲（Sweet Spot）

- **フレームワーク非依存（JS/TS標準対応メタテンプレート）:** Next.js / Vite+React / Remix / SvelteKit / Astro / Nuxt 等の特定フレームワークへ固定せず、要件に応じて技術選定したうえで同一の品質ガードレール（軽量SDD・Vertical Slice境界・Web標準ファースト・実ブラウザE2E・単一ランナー検証）を適用します。標準ビルトイン検査（`deps`・`boundary`・`ui-catalog`・`e2e-hygiene`）は JS/TS エコシステムを標準対象とし、他言語やプロジェクト固有要件は `customChecks` で拡張します（ハーネス・検証ランナーは Node.js 20+、ローカルの `.githooks/pre-commit` は macOS / Linux / WSL / Git Bash 等の POSIX シェル環境を前提とします）。
- **実証済みの適用規模:** 個人開発〜小規模フルスタック Web アプリ（目安 **〜8スライス程度**）で、2スライス目以降の立ち上がり速度・一貫性・不具合検出力が最も高く機能します。
- **中規模化・拡張時の注意点:**
  - **10スライス超:** ローカル単一ワーカーの全件E2E（`verify:full`）が線形に重くなるため、日常は `verify:task <slice>` を徹底し、CIではテストの並列化・シャーディングを検討してください。
  - **未検証・高リスク領域:** 複雑な認証/認可（RBAC・マルチテナント）、外部課金/Webhook連携、破壊的DBマイグレーション、SVG/Canvas 等の高度ビジュアル表現では、事前設計と追加の結合・セキュリティ検証を組み合わせてください。

---

## 2. ファイル構成と保護区分

| パス | 役割 | 保護区分 | 初期化後の扱い |
| :--- | :--- | :--- | :--- |
| `BOOTSTRAP.md` | 初回ヒアリング・構成確定・スキャフォールディング手順 | 導入用 | 初期化完了時に削除 |
| `.ai-rules/00-core-immutable.md` | AI駆動開発コア規約（境界・検証マトリクス・Rule of Three・安全境界） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `.ai-rules/10-project-config.md` | プロジェクト固有設定（スタック・2口Public API・検証コマンド・UIガードレール） | **Project Config**（合意のうえ更新可） | 構成変更時に更新 → `AGENTS.md` 同期 |
| `.ai-rules/20-project-mutable.md` | AI自律学習メモ（上限50行） | **Mutable** | 知見獲得時にAI更新 → `AGENTS.md` 同期 |
| `AGENTS.md` | `.ai-rules/{00,10,20}` から自動生成されるAI向け規範 | 自動生成物 | `node scripts/sync-ai-rules.mjs` で同期 |
| `docs/PRODUCT_SPEC.md` | プロダクト全体地図（画面・データモデル・スライス一覧） | アプリ仕様 | 機能追加時に更新 |
| `docs/AI_DEV_PLAYBOOK.md` | AIの標準実行手順（Phase 1〜6）・スキャフォールディング要件・報告形式 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `docs/TEMPLATE_GUIDE.md` | 本ファイル（テンプレートの思想・ハーネス限界・保守手順） | テンプレートガイド | 必要時に参照（不要ならアプリ側で削除可） |
| `harness.config.json` | パスエイリアス（`aliasPrefix`・複数対応 `aliases`）・境界（`publicApiFiles`・`sharedUiForbiddenDirs`）・SDD（`e2eExemptSlices`）・`customChecks`・`verify` 定義 | **Project Config**（合意のうえ更新可） | 構成変更・ハーネス洗練時に更新 |
| `scripts/project-checks/*` | 現場固有のカスタムハーネススクリプト（`customChecks` から実行） | **Project Config**（合意のうえ追加・更新可） | 開発の中で継続的に追加・洗練 |
| `scripts/check-harness.mjs` | 7ステージ軽量ハーネス検証（基本6ステージ＋現場拡張 `custom`） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/check-harness.test.mjs` | ハーネス・同期・検証ランナーのゼロ依存自己テスト（`node --test`） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/sync-ai-rules.mjs` | `.ai-rules/` → `AGENTS.md` 同期＆未初期化・プレースホルダ検知 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/verify-task.mjs` | `harness.config.json` の `verify.task` を単一Nodeプロセスで直列実行（`<slice>` / `--changed` 自動判定対応） | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `scripts/verify-full.mjs` | `harness.config.json` の `verify.full` を単一Nodeプロセスで直列実行 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `.githooks/pre-commit` | Core Rules ロック・Project Config 変更通知・未ステージ設定/仕様ブロック＆作業ツリー警告・`check-harness.mjs` 実行 | **Core Rules**（`pre-commit` でロック） | 原則不変 |
| `.github/workflows/ci.yml` | シークレットスキャン（`gitleaks`）＋ハーネス自己テスト＋ `check:harness` ＋ PR時 Core Rules 変更保護（`allow-core-edit` ラベル時のみ許可）＆ Project Config 変更サマリー通知＋ `verify:full` CI | **Project Config**（合意のうえ更新可） | 構成変更時に更新 |
| `.github/CODEOWNERS` | Core Rules・CI ワークフロー・Project Config の人間レビュー必須化用ひな形（初期状態はコメントアウト） | 任意設定 | 利用時にハンドル置換＆コメント解除（不要なら放置・削除可） |
| `README.md` | テンプレート最小案内（初期化時にアプリ説明書へ全面書き換え） | アプリ説明書 | アプリ説明書として継続更新 |

---

## 3. ハーネスの責務境界と正規表現解析の限界

### 機械検証する項目（`scripts/check-harness.mjs`）
1. **`rules`:** 未初期化マーカー・プレースホルダ残存、`BOOTSTRAP.md` 残存、`20-project-mutable.md` 行数上限、`AGENTS.md` 同期一致
2. **`deps`:** JSON 依存マニフェスト（`package.json` 等）のプレリリース版混入（`deps.manifest` が `null` または非JSONマニフェスト時は標準検査をスキップし、必要時は `customChecks` で検証）
3. **`boundary`:** 禁止領域参照、共有層→スライス/アプリ逆依存、スライス→アプリ合成層（`appDir`）逆依存、共有UI→共有ドメインおよび `boundary.sharedUiForbiddenDirs`（`shared/db` 等の非UI共有領域）依存、別スライス内部実装参照（`publicApiFiles` 配列による複数公開口対応）、Public API 経由のスライス間循環依存
4. **`sdd`:** 各スライスの `SPEC.md` 存在・行数上限、`docs/PRODUCT_SPEC.md` 記載漏れ、単体/結合テスト存在、E2Eテスト存在（`sdd.e2eExemptSlices` でUIなしスライスのみ除外可）
5. **`ui-catalog`:** 共有UIディレクトリ配下の部品が共有UIカタログから再エクスポートされているか
6. **`e2e-hygiene`:** `.only()` 禁止、理由なき `.skip()` / `.fixme()` / 固定時間待機（`waitForTimeout` / `setTimeout` sleep）禁止、および `harness-allow` 件数・理由のサマリー出力
7. **`custom`（現場拡張スロット）:** `harness.config.json` の `customChecks`（例：`[{ "name": "auth-guard", "cmd": "node scripts/project-checks/auth-guard.mjs" }]`）を順次実行。コアの保護を緩めることなく、現場固有の規約（クライアントから `server.ts` への誤参照禁止、純粋ドメイン層から DB/HTTP への依存禁止など）や再発した罠を機械検証へ昇格できる。

### 現場でハーネスを洗練させる進化サイクル
1. **初回遭遇の罠・回避策:** タスク完了時（Phase 6）に AI が `.ai-rules/20-project-mutable.md` へ自動記録する。
2. **再発する罠・機械化できる規約:** Linter ルールや `scripts/project-checks/*`（`customChecks`）へ昇格させ、該当メモを `20-project-mutable.md` から削除（卒業）する。これにより 50 行上限を「制限」ではなく「機械化を促す圧力」として機能させる。

### ハーネスでは保証しない項目（テスト・AIレビュー・人間判断の責務）
- 仕様の業務的な正しさ・網羅性
- テストのアサーション品質・エッジケースの妥当性
- UI/UX の使いやすさ・視覚デザイン品質
- アーキテクチャ分割や抽象化の適正さ

### 正規表現ベース解析の対応範囲と限界
依存ゼロ・高速実行を維持するため、`boundary` ステージは AST パーサを使わず非バックトラック正規表現で静的 import/export を抽出しています。
- **対象構文・走査範囲:** ESM の `import "..."`、`import/export [type] ... from "..."`、静的文字列引数の `import("...")`（標準対象ファイルは `srcDir` 配下の `.ts` / `.tsx` / `.js` / `.jsx`）。`srcDir` 配下のみを走査するため、Next.js App Router 等を含めアプリコードは `src/` 配下へ集約する構成を標準推奨とします（`srcDir: "."` とするとルート設定ファイル等も走査対象になります）。
- **既知の限界:** CommonJS の `require()`、変数・テンプレートリテラルによる動的 `import()`、文字列リテラル内部に書かれた疑似 `import ... from "..."`、および単一ファイルコンポーネント（`.vue` / `.svelte` / `.astro`）の `<script>` ブロック抽出や JSX テキスト内の特殊な `/` 並びは精密に解析できません。これらを厳密に検査したい場合は、プロジェクト側の ESLint（`import/no-restricted-paths` 等）や `customChecks` を併用してください。

---

## 4. 検証ランナー（`verify:task` / `verify:full`）の仕組み

パッケージマネージャの多重ネスト（`pnpm run A && pnpm run B`）によるメモリ圧迫を避けるため、`harness.config.json` の `verify` 定義を単一 Node プロセスから直列・Fail-Fast 実行します。ステップ定義に `"skipIfE2eExempt": true` を指定すると（標準の `e2e-slice` ステップで有効）、`sdd.e2eExemptSlices` に登録された UI なしスライスの E2E 実行を自動でスキップします。各ステップは Node.js の `shell: true`（Windows では `cmd.exe`）経由で実行されるため、クロスプラットフォーム互換性を保つ場合は `NODE_ENV=test ...` 等の POSIX 固有構文を避け、`cross-env` や Node スクリプト・CLI フラグを使用してください。

```bash
# 変更差分から自動判定（共有領域・認証関連パス・ロックファイル・主要ルート設定・scripts/project-checks/・verify.fullTriggerPaths〔ファイルまたはディレクトリの前方一致パス指定・glob非対応〕変更時は自動で verify:full へ昇格）
node scripts/verify-task.mjs --changed

# 特定ブランチ差分を含めて自動判定（PR前など）
node scripts/verify-task.mjs --changed --base=main

# スライス指定実行（{slice} プレースホルダを置換）
node scripts/verify-task.mjs <slice>

# スライス未指定時は cmdWhenNoSlice にフォールバック
node scripts/verify-task.mjs

# 全件検証
node scripts/verify-full.mjs

# 実行されるコマンド列の確認（実行せず表示のみ）
node scripts/verify-task.mjs --changed --dry-run
```

### 参考：確定済み `harness.config.json` サンプル（フルスタック TypeScript 構成例）

初回ブートストラップ時にプレースホルダを確定させる際の参考構成です（不要ステップや非採用ツールは `null` に設定します）。

```json
{
  "srcDir": "src",
  "aliasPrefix": "@/",
  "aliases": {},
  "sourceExtensions": [".ts", ".tsx", ".js", ".jsx"],
  "boundary": {
    "sliceDir": "src/features",
    "publicApiFiles": ["index.ts", "server.ts"],
    "sharedDir": "src/shared",
    "sharedUiDir": "src/shared/ui",
    "sharedDomainDir": "src/shared/domain",
    "sharedUiForbiddenDirs": ["src/shared/db"],
    "appDir": "src/app",
    "forbiddenTargets": ["_archive"]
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
  "uiCatalog": {
    "enabled": true,
    "dir": "src/shared/ui",
    "catalogFile": "src/shared/ui/index.ts",
    "ignoreRegex": "(index\\.|\\.(test|spec|e2e|stories)\\.|\\.d\\.ts$)"
  },
  "e2eHygiene": {
    "dirs": ["src/features", "e2e"],
    "fileRegex": "\\.e2e\\.(ts|tsx|js|jsx)$"
  },
  "deps": {
    "manifest": "package.json",
    "allowPrerelease": []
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
      { "name": "modern-web", "cmd": null }
    ]
  }
}
```

---

## 5. Project Configuration の変更と冪等な再設定

- 初回初期化後に技術スタック・ディレクトリ構成・`publicApiFiles`・`e2eExemptSlices`・検証コマンド・CI を変更する場合は、`.ai-rules/10-project-config.md`・`harness.config.json`・`.github/workflows/ci.yml` を合意のうえ更新し、`node scripts/sync-ai-rules.mjs` と `node scripts/check-harness.mjs` を実行します（`.githooks/pre-commit` は変更を警告表示しつつコミットをブロックしません）。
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
   新規アプリリポジトリの **Settings → Rules → Rulesets** で `main` ブランチの Required status checks に `Secret Scan (Gitleaks)`・`Harness Check (Fail-Fast)`・`Full Verification (verify:full)` を登録すると、ローカルフック迂回時も確実に保護できます。さらに `.github/workflows/ci.yml` 自体の改変によるガード無効化を防ぐため、同梱の `.github/CODEOWNERS`（`@your-github-handle` を置換してコメント解除）と Rulesets の「Require review from Code Owners」を併用することを推奨します（また `.githooks/pre-commit` の `check-harness` は作業ツリーを検証するため、部分ステージ時は警告が表示されます）。
