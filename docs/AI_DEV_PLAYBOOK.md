# AI Development Execution Playbook

本手順書は `AGENTS.md`（ルール・設定の唯一の真実）に従ってタスクを完遂するための標準実行手順である。制約・検証マトリクス・パス・コマンド定義は `AGENTS.md` を参照し、本ファイルには重複記載しない。

## 1. Execution Phases（日常開発の実行手順）

1. **Phase 1: Stop Check（着手前判定）**
   - `AGENTS.md` 第4章の停止条件・事前承認対象に該当するか確認する。該当する場合は実装せず「Section 5: Stop Report」を出力して待機する。
   - **Project Configuration・現場拡張ハーネス（`10`・`harness.config.json`・`ci.yml`・`scripts/project-checks/*`）の変更:** `AGENTS.md` 第1章に従い着手前に理由・影響・ロールバック方針を合意してから更新する。
2. **Phase 2: Read-before-Write（事前調査）**
   - `AGENTS.md`、`docs/PRODUCT_SPEC.md`、対象または類似スライス1つ（`SPEC.md`・実装・単体/E2Eテスト）、および `10` 指定の共有UIカタログ・トークン定義を読み込む。
   - 3スライス以上で重複する純粋ドメイン補助が見つかった場合は、Rule of Three に従い共有領域への昇格を検討する。
3. **Phase 3: Spec First & Design（仕様確定と設計）**
   - **最初の機能スライス着手前（データ永続化を持つアプリ）:** 実装前に `docs/PRODUCT_SPEC.md` で主要エンティティの多重度（`1:N` / `N:M`）と破ってはいけない主要不変条件（3〜5個）を合意する。
   - **新機能・大きな仕様変更:** コードを書く前に「Section 3: Feature SPEC Template」で対象スライスの `SPEC.md` 案（必要時は `docs/PRODUCT_SPEC.md` 更新案）を提示し、合意を得てから次へ進む。
   - **複数スライスの一括委任時:** 原則として全対象スライスの `SPEC.md` 案（＋`docs/PRODUCT_SPEC.md` 更新案）を実装前に1回でまとめて提示・合意してから連続実装する。人間が明示的に「SPEC 事前確認なしで一括実装可」と委任した場合のみ、標準テンプレート準拠で `SPEC.md` を作成しながら連続実装し完了報告でまとめてレビューを仰ぐ（金額・権限・データ破壊等の本質的曖昧さがある停止条件は引き続き中断）。
   - **軽微な改修:** 既存 `SPEC.md` の更新要否を確認し、実装と同時に最新状態へ更新する。
   - UI・インタラクション変更時は実装前に `10` 指定の Web 標準ガイド（設定時）を参照し、`10` の Baseline ターゲット内でネイティブ HTML/CSS 優先の方針を確定する。
4. **Phase 4: Implement & Test（実装とテスト）**
   - **選択的 Test-First:** バグ修正では先に再現テスト（失敗確認）を書いてから修正し、状態遷移・不変条件・業務計算などの純粋ドメインロジックも `SPEC.md` 基準の単体テスト先行を推奨する（UI・配線は実装後の検証でよい）。
   - `AGENTS.md` 第2・3章に従い最小Diffで実装し、`SPEC.md` の受け入れ基準・異常系に基づき単体/結合テストおよび必要な実ブラウザE2Eテストを追加・更新する。
   - 画面・データモデル・スライス構成が変わった場合は `docs/PRODUCT_SPEC.md` を、アプリ概要・機能・起動/テスト手順に影響がある場合は `README.md` も最新化する。
5. **Phase 5: Verification Gate（変更種別ごとの検証）**
   - 実装途中の構造確認は `node scripts/check-harness.mjs`（部分再実行は `--only=<stage>`）を随時実行する。
   - 完了前は `AGENTS.md` 第3章の検証マトリクスに従い、該当する検証（`node scripts/verify-task.mjs --changed` / `verify:task <slice>` / `verify:full` 等）を実行して終了コード `0` を確認する（未コミットのまま共有領域等を跨いで連続実装する場合は `verify:task <slice>` を明示指定する）。
   - 検出された `harness-allow` は不要なものを削除し、残存分は完了報告へ必ず明記する。
   - E2Eを実行できない環境制約がある場合は完了扱いにせず「Section 5: Stop Report」で報告する。
6. **Phase 6: Learning Sync（振り返り＆自動記録・ハーネス昇格ゲート）**
   - タスク中に想定外のエラー・タイムアウト・Flaky・リトライ・ツール/FW仕様罠・回避策が1回でも発生した場合、素通りせず `AGENTS.md` 第5章の進化サイクルに従い判定・反映する（`20-project-mutable.md` 更新時は `node scripts/sync-ai-rules.mjs` と `--check` を実行）。
   - テンプレート自体の普遍的な改善提案に気づいた場合は完了報告へ任意で1〜2行添える（`20` へは書かない）。

## 2. Scaffolding Standard Requirements（初回スキャフォールディング標準要件）
アプリ土台の初回構築時は、機能実装に入る前に以下を揃えて CI（`harness` → `verify-full`）の疎通を確認する。
1. **アプリ初期化と2口 Public API 構成:** フルスタック構成ではクライアント入口・サーバー入口（例: `index.ts` / `server.ts`）を分離し、`harness.config.json` の `boundary.publicApiFiles` と一致させる。
2. **標準スクリプトと単一ランナー登録:** `package.json`（またはタスクランナー）へ `prepare`, `sync:ai-rules`, `check:ai-rules`, `check:harness`, `verify:task`（`node scripts/verify-task.mjs`）, `verify:full`（`node scripts/verify-full.mjs`）, `test:e2e`, `test:e2e:smoke`（および Web 標準監査を有効にする場合は `audit:modern-web` 等）を登録し、`harness.config.json` の `verify.task` / `verify.full` を実コマンドで確定させる（パッケージマネージャの多重ネストを避ける）。
3. **UIガードレール Linter:** 基礎インタラクティブ要素の生HTML直書き禁止とデザイントークン強制ルールを設定する。
4. **E2E共通基盤と初期スモークE2E:** 選定スタックに適した軽量ヘルパーと実行設定を用意し、以下4要件を満たす。
   - **エラー監視:** 未処理例外・意図しないコンソールエラー・5xx 応答を失敗検知しつつ、異常系検証で意図的に発生させる 4xx ログのみ明示除外可能にする。
   - **状態独立と再現性:** テスト間で状態（DB・クライアントストレージ等）を独立させ、リロード永続化検証や共有テスト資源の並列競合を起こさない構成にする。
   - **開発環境との非干渉:** 開発サーバと衝突せず再現性高く配信できる実行環境（本番相当のビルド済み配信や別ポート等）と、環境リソースに見合う並列度を設定する。
   - **初期スモークE2E:** アプリシェル（主要ランドマーク・可視コントロール操作・Desktop/Mobile での横はみ出し）を検証し、スライス合成層（`appDir`）の品質下限を担保する。
5. **`README.md` 更新:** 実際のセットアップ・起動・検証コマンドへ同期する。

## 3. Feature SPEC Template（`<sliceDir>/<slice>/SPEC.md`・目安20〜30行・上限50行）
```markdown
# Feature: <機能名>

- **目的:** [誰が何のために使うか 1〜2行]
- **関連画面 / Public API:** [ルートパスや公開シンボル（クライアント/サーバー）]
- **利用する共有UI / 外部依存:** [利用する共有UI部品や共有ドメイン]

## ユーザー操作・振る舞い（正常系）
1. [操作と期待結果]
2. [データ永続化や画面遷移]

## 受け入れ基準（単体・E2Eの根拠）
- [ ] [観測可能な検証条件1]
- [ ] [観測可能な検証条件2]

## 主要異常系・境界条件
- [バリデーション失敗・権限エラー・通信失敗時の振る舞い]
```

## 4. Completion Report Format（完了報告）
```markdown
## 完了報告
- **変更概要:** [1〜3行で実施内容]
- **変更ファイル:** [主な追加・変更ファイル]
- **仕様・設定同期:** [`SPEC.md`・`docs/PRODUCT_SPEC.md`・`README.md`・Project Configuration（変更時は理由/影響/ロールバック）の更新内容／なし]
- **Web標準 / UI確認:** [参照した Web 標準ガイド（設定時）、利用した共有UI、Web 標準監査結果／対象外]
- **検証結果:**
  - 適用した検証区分: [純粋ロジック / API・DB / `verify:task <slice>` / `verify:full`]
  - `check:harness`（rules/deps/boundary/sdd/ui-catalog/e2e-hygiene/custom）: PASS / FAIL
  - 静的検証（型・Lint）: PASS / FAIL
  - 単体・結合テスト: PASS（件数） / FAIL
  - E2Eテスト（実行区分: スライス+スモーク / 全件 / 対象外理由）: PASS（件数） / FAIL
- **例外・`harness-allow`:** [`check:harness` で検出された `harness-allow` 件数・理由、型回避/Linter抑制・無関係な既存失敗など／なければ「0件・なし」]
- **学習メモ更新・ハーネス昇格（Phase 6）:** [更新あり（追記内容） / 昇格提案あり（対象と内容） / なし（想定外の罠・回避策なし、または単発修正のみ）]
- **テンプレート改善メモ（任意）:** [フレームワーク非依存でテンプレート側へ還元すべき気づきがあれば1〜2行／なければ省略可]
```

## 5. Stop Report Format（作業中断・確認依頼）
```markdown
## 作業中断・確認依頼
- **該当した停止条件 / Project Configuration変更 / 未検証制約:** [具体的に記載]
- **背景と影響範囲:** [判断が必要な理由と影響範囲]
- **提案（案A / 案B）とロールバック方針:** [メリット・デメリット・推奨案・戻し方]
- **確認事項:** [決定してほしい点]
```
