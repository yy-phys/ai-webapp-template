<!-- INIT_REQUIRED -->
# デザイン方針（DESIGN.md / 目安30〜50行）

> 本ファイルは UI の見た目・余白リズム・コンポーネント方針・避けるべき表現（AI Slop 防止）を規定する。UI を伴う実装・改修前に必ず参照し、トークン定義（CSS 変数等）と整合させる。

## 1. トーン＆ビジュアル方針
- **雰囲気・方向性:** {{DESIGN_TONE_AND_PERSONALITY}}
- **対応テーマ:** {{COLOR_SCHEME_POLICY}}

## 2. カラー役割（生カラー直書き禁止・トークン経由のみ）
- **背景 / サーフェス / 境界線:** {{SURFACE_AND_BORDER_TOKENS}}
- **プライマリ（主要 CTA・アクティブ状態専用）:** {{PRIMARY_COLOR_INTENT}}
- **ステータス色（成功・警告・エラー）:** {{SEMANTIC_STATUS_COLORS}}

## 3. タイポグラフィ・余白リズム
- **フォント・階層:** {{TYPOGRAPHY_SCALE}}
- **スペーシング基準:** {{SPACING_AND_RADIUS_RHYTHM}}

## 4. レイアウト・コンポーネント原則（Do / Don't）
- **Do:**
  - {{DESIGN_DO_RULES}}
- **Don't（AI Slop 防止）:**
  - {{DESIGN_DONT_RULES}}
