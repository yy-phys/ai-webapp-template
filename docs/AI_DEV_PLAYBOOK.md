# AI Development Execution Playbook

本手順書は `AGENTS.md`（ルール・設定の唯一の真実）に従ってタスクを完遂するための標準実行手順である。制約・検証マトリクス・パス・コマンド定義は `AGENTS.md` を参照し、本ファイルには重複記載しない。

## 1. Execution Phases（日常開発の実行手順）

1. **Phase 1: Stop Check（着手前判定）**
   - `AGENTS.md` 第4章の停止条件・事前承認対象に該当する場合は実装せず「Section 4: Stop Report」を出力して待機する。
   - Project Configuration・現場拡張ハーネス変更時は `AGENTS.md` 第1章に従い理由・影響・ロールバック方針を事前合意する。
2. **Phase 2: Read-before-Write（事前調査）**
   - `AGENTS.md`、`docs/PRODUCT_SPEC.md`、対象または類似スライス1つ（`SPEC.md`・実装・テスト）、共有UIカタログ・トークン定義を確認する。
3. **Phase 3: Spec First & Design（仕様確定と設計）**
   - **最初の機能スライス着手前（永続化あり）:** `docs/PRODUCT_SPEC.md` で主要エンティティの多重度と主要データ不変条件（3〜5個）を合意する。
   - **新機能・大きな仕様変更:** 実装前に「Section 2: Feature SPEC Template」で `SPEC.md` 案（横断制約が変わる場合のみ `docs/PRODUCT_SPEC.md` 更新案も）を提示し合意を得る。複数スライス一括委任時はまとめて事前提示する（明示的に事前確認省略を委任された場合のみ連続実装し完了報告でレビューを仰ぐ）。
   - **軽微な改修:** 既存 `SPEC.md` の更新要否を確認し、実装と同時に最新化する。
4. **Phase 4: Implement & Test（実装とテスト）**
   - 合意済み `SPEC.md` を根拠にテスト先行（バグ修正の再現テスト・受け入れ条件や純粋ロジックの先行テスト）を基本とし、`AGENTS.md` 第2・3章に従って対象スライス配下に閉じた最小Diffで実装・テストする。
   - コードから読めない重要な設計判断（「なぜそうしたか」）が生じた場合のみ `docs/decisions/NNNN-*.md`（10〜20行）へ記録する。
5. **Phase 5: Verification Gate（変更種別ごとの検証）**
   - 実装途中は `node scripts/check-harness.mjs`（部分: `--only=<stage>`）で随時確認し、完了前は `AGENTS.md` 第3章の検証マトリクスに該当する検証コマンドの終了コード `0` を確認する（未コミットで複数領域を跨ぐ連続実装時は `verify:task <slice>` を明示指定）。
   - 残存する `harness-allow` は不要分を削除したうえで完了報告へ明記する。E2E実行不能な環境制約時は「Section 4: Stop Report」で中断報告する。
6. **Phase 6: Learning Sync（振り返り＆ハーネス昇格ゲート）**
   - 想定外のエラー・Flaky・リトライ・ツール/FW仕様罠・回避策が1回でも発生した場合は `AGENTS.md` 第5章に従い記録または昇格提案を行う。
   - テンプレート自体の普遍的な改善案に気づいた場合のみ完了報告へ1〜2行添える（`20` へは書かない）。

## 2. Feature SPEC Template（`<sliceDir>/<slice>/SPEC.md`・目安20〜30行・上限50行）
```markdown
# Feature: <機能名>

- **目的:** [誰が何のために使うか 1〜2行]
- **関連画面 / Public API:** [ルートパスや公開シンボル（クライアント/サーバー）]
- **利用する共有UI / 外部依存:** [利用する共有UI部品や共有ドメイン]

## ユーザー操作・振る舞い（正常系）
1. [操作と期待結果]
2. [データ永続化や画面遷移]

## 受け入れ基準（テストの根拠）
- [ ] AC-01: [観測可能な検証条件1]
- [ ] AC-02: [観測可能な検証条件2]

## 主要異常系・境界条件
- [権限エラー・二重送信・バリデーション失敗・外部通信失敗時の振る舞い]
```

## 3. Completion Report Format（完了報告）
```markdown
## 完了報告
- **変更概要:** [1〜3行で実施内容]
- **変更ファイル:** [主な追加・変更ファイル]
- **仕様・設定同期:** [`SPEC.md`・`docs/PRODUCT_SPEC.md`・`README.md`・Project Configuration の更新内容／なし]
- **Web標準 / UI確認:** [参照した Web 標準ガイド、利用した共有UI、Web 標準監査結果／対象外]
- **検証結果:**
  - 適用した検証区分: [純粋ロジック / API・DB結合 / `verify:task <slice>` / `verify:full`]
  - `check:harness`: PASS / FAIL
  - 静的検証（型・Lint）: PASS / FAIL
  - 単体・結合テスト: PASS（件数） / FAIL
  - E2Eテスト（実行区分: スライス+スモーク / 全件 / 対象外理由）: PASS（件数） / FAIL
- **例外・`harness-allow`:** [検出された `harness-allow` 件数・理由、型回避/Linter抑制・無関係な既存失敗／なければ「0件・なし」]
- **学習メモ更新・ハーネス昇格（Phase 6）:** [更新あり / 昇格提案あり / なし]
- **テンプレート改善メモ（任意）:** [あれば1〜2行／なければ省略可]
```

## 4. Stop Report Format（作業中断・確認依頼）
```markdown
## 作業中断・確認依頼
- **該当した停止条件 / Project Configuration変更 / 未検証制約:** [具体的に記載]
- **背景と影響範囲:** [判断が必要な理由と影響範囲]
- **提案（案A / 案B）とロールバック方針:** [メリット・デメリット・推奨案・戻し方]
- **確認事項:** [決定してほしい点]
```
