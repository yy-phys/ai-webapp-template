# AI Development Execution Playbook

本手順書は `AGENTS.md`（ルール・制約の唯一の真実）を遵守してタスクを完遂するための標準実行手順である。すべての制約・禁止事項・パス・コマンド定義は `AGENTS.md` を参照すること。

## 1. Execution Phases（実行手順）

1. **Phase 1: Stop Check（着手前判定）**
   - `AGENTS.md` 第4章の停止条件・事前承認対象に該当するか確認する。1つでも該当する場合は実装せず「Section 4: Stop Report」を出力して待機する。
2. **Phase 2: Read-before-Write（事前調査）**
   - `AGENTS.md`（特に `10` と `20`）、`docs/PRODUCT_SPEC.md`、対象または類似スライス1つ（`SPEC.md`・実装・単体テスト・E2Eテスト）、および `10` 指定の共有UIカタログ・トークン定義を読み込む。
3. **Phase 3: Spec First & Design（仕様確定と設計）**
   - **新機能・大きな仕様変更:** コードを書く前に「Section 2: Feature SPEC Template」で対象スライスの `SPEC.md` 案（必要に応じて `docs/PRODUCT_SPEC.md` の更新案）を提示し、人間の合意を得てから次へ進む。
   - **軽微な改修:** 既存 `SPEC.md` の更新要否を確認し、実装と同時に最新状態へ更新する。
   - `AGENTS.md` 第2章に従い共有領域とスライス内の責務を分ける。UI・インタラクション変更時は実装前に `modern-web-guidance` スキルでガイドを検索し、`10` の Baseline ターゲット内でネイティブHTML/CSS優先の方針を確定する。
4. **Phase 4: Implement & Test（実装と二層テスト）**
   - `AGENTS.md` 第2・3章に従い最小Diffで実装する。`SPEC.md` の受け入れ基準・異常系に基づき、単体/結合テストおよび実ブラウザE2Eテストを追加・更新する。
   - 画面・データモデル・スライス構成が変わった場合は `docs/PRODUCT_SPEC.md` を、アプリ概要・主な機能・環境構築・コマンド等に影響がある場合は `README.md` も最新化する。
5. **Phase 5: Verification Gate（検証ゲート）**
   - 実装途中の構造確認は `check:harness`（失敗ステージの再確認は `node scripts/check-harness.mjs --only=<stage>`）を随時実行する。
   - 完了前の最終ゲートは変更範囲に応じて `10` の定義に従い実行し、終了コード `0` を確認する。
     - 特定スライスのみの変更 → **`verify:task`**
     - 機能完成時、または共有領域・認証・レイアウト変更時 → **`verify:full`**（`audit:modern-web` の不要JS/レガシー指摘も解消する）
   - E2Eを実行できない環境制約がある場合は完了扱いにせず「Section 4: Stop Report」で報告する。
6. **Phase 6: Learning Sync（必要時のみ）**
   - 再現性のある制約・罠・E2E知見を得た場合のみ `.ai-rules/20-project-mutable.md` を更新し、`node scripts/sync-ai-rules.mjs` と `--check` を実行する。

## 2. Feature SPEC Template（`[10指定のスライス配置先]/SPEC.md` の標準形式・目安20〜30行）
```markdown
# Feature: <機能名>

- **目的:** [誰が何のために使うか 1〜2行]
- **関連画面 / Public API:** [ルートパスや公開シンボル]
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

## 3. Completion Report Format（完了報告）
```markdown
## 完了報告
- **変更概要:** [1〜3行で実施内容]
- **変更ファイル:** [主な追加・変更ファイル]
- **仕様同期:** [対象 `SPEC.md`・`docs/PRODUCT_SPEC.md`・`README.md` の更新内容／なし]
- **Web標準 / UI確認:** [参照した modern-web-guidance、利用した共有UI、`audit:modern-web` 結果]
- **検証結果:**
  - 実行ゲート: `verify:task` / `verify:full`
  - `check:harness`（rules/deps/boundary/sdd/ui-catalog/e2e-hygiene）: PASS / FAIL
  - 静的検証（型・Lint）: PASS / FAIL
  - 単体・結合テスト: PASS（件数） / FAIL
  - E2Eテスト（実行区分: スライス+スモーク / 全件）: PASS（件数） / FAIL
- **置いた前提・例外対応:** [軽微な判断・例外対応（型回避/Linter抑制/`harness-allow` 等）・無関係な既存テスト失敗など／なければ「なし」]
- **学習メモ更新:** [更新あり（内容） / なし]
```

## 4. Stop Report Format（作業中断・確認依頼）
```markdown
## 作業中断・確認依頼
- **該当した停止条件 / 未検証制約:** [具体的に記載]
- **背景と影響範囲:** [判断が必要な理由と影響範囲]
- **提案（案A / 案B）:** [メリット・デメリットと推奨案]
- **確認事項:** [決定してほしい点]
```
