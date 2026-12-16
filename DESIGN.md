<!-- INIT_REQUIRED -->
# デザイン方針（DESIGN.md / 目安50〜80行）

> 本ファイルは UI の視覚言語（見た目・余白リズム・奥行き・主要コンポーネント規約・レスポンシブ・AI Slop 防止）を規定する。UI を伴う実装・改修前に必ず参照し、デザイントークン定義（CSS 変数等）と整合させる。

## 1. トーン＆ビジュアル方針（Visual Theme & Atmosphere）
- **雰囲気・方向性:** {{DESIGN_TONE_AND_PERSONALITY}}
- **情報密度・対応テーマ:** {{DENSITY_AND_COLOR_SCHEME}}

## 2. カラー役割（Color Palette & Roles / トークン経由のみ）
- **背景 / サーフェス / 境界線:** {{SURFACE_AND_BORDER_TOKENS}}
- **テキスト階層（主・補助・ミュート）:** {{TEXT_HIERARCHY_TOKENS}}
- **プライマリ（主要 CTA・アクティブ状態専用）:** {{PRIMARY_COLOR_INTENT}}
- **ステータス色（成功・警告・エラー）:** {{SEMANTIC_STATUS_COLORS}}

## 3. タイポグラフィ＆余白リズム（Typography & Layout Principles）
- **フォント・サイズ階層:** {{TYPOGRAPHY_SCALE}}
- **スペーシング・最大幅・整列:** {{SPACING_AND_LAYOUT_RHYTHM}}

## 4. 奥行き・サーフェス表現（Depth & Elevation）
- **カード／セクション区切り（枠線 vs 影）:** {{SURFACE_SEPARATION_STYLE}}
- **浮遊要素（モーダル・ポップオーバー・トースト）:** {{FLOATING_ELEVATION_RULE}}

## 5. 主要コンポーネント規約（Component Stylings）
- **ボタン（Primary / Secondary / Ghost / Danger・状態変化）:** {{BUTTON_STYLING_RULE}}
- **入力フォーム・ラベル・エラー表示:** {{FORM_AND_INPUT_RULE}}
- **カード・テーブル・バッジ・モーダル:** {{CARD_TABLE_MODAL_RULE}}

## 6. レスポンシブ＆アクセシビリティ（Responsive Behavior）
- **ブレークポイント・モバイル積み上げ方針:** {{RESPONSIVE_BREAKPOINTS_AND_STACKING}}
- **タッチ領域・フォーカス可視化・コントラスト:** {{TOUCH_FOCUS_CONTRAST_RULE}}

## 7. Do / Don't（AI Slop 防止）
- **Do:**
  - {{DESIGN_DO_RULES}}
- **Don't:**
  - {{DESIGN_DONT_RULES}}
