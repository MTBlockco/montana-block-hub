# Butcher block job sheet: calculator procedure

This is how Montana Block works out an end-grain butcher block job sheet. The Hub calculator (Ask → Calculators → End Grain Butcher Block) follows it. The worked example at the end is Whitewood Transport order #3659: 25 boards, 12×18×2, walnut border with a cherry interior.

---

## 1. Shop constants (in the calculator's ⚙ Shop settings)

| Constant | Value | Notes |
|---|---|---|
| Layer size | 1-11/16" (1.6875) | Every layer of every end-grain block. It is also the thickness strips are milled to. |
| Glue-up #1 length | 51" | Standard panel length. |
| Glue-up oversize | +1/4" | Each glue-up is finished size + 1/4" in each direction. Mitchell's rule: "always add 1/4 to butcher sizes." |
| Flattening allowance | 1/4" | Added to the finished thickness (custom thicknesses). |
| Saw kerf | 1/8" | Added to the finished thickness (custom thicknesses). |
| Standard thickness | 2" | Anything else is custom. |
| Standard slice (2" boards) | 2-3/16" | Mitchell, Dec 9, 2026. |
| Standard rip sizes | 4", 3", 2", 1-1/2", 1", 1/2" | **Always use these for glue-up #1 when a standard layout works** (Mitchell, Dec 9–10). |
| Rip oversize | +1/8" | Strips are ripped 1/8" wide, then planed to final width before glue-up. |
| Strip increment | 1/2" (1/8" allowed) | Fallback when no standard-rip layout works. |
| Minimum seam break | 1-1/2" | A target. See step 5. |
| Lumber waste factor | 30% | Editable. |

## 2. Inputs

- Finished length L and width W, in inches. L is the longer side.
- Finished thickness T (default 2").
- Board count N, plus extra panels if wanted (default: whatever the panels yield).
- Pattern: plain (one wood), or border species + interior species + strip layout (step 4).
- Whether it has solid border end rows (default yes for bordered boards).

## 3. Core math

1. **Layer direction:** layers always stack along the longest dimension (L). Each slice from glue-up #1 runs across the short side (W).
2. **Layers per board:** `layers = ceil((L + 1/4) / 1.6875)`. Going over is fine because it's wiggle room. Glue-up #2 length = `layers × 1.6875`.
3. **Slice width (end-grain height):** 2-3/16 for 2" boards (shop standard). Custom thickness: `slice = T + 1/4 + 1/8` (for example, 1-1/4" finish gives 1-5/8").
4. **Slices per glue-up #1:** `floor(51 / slice)`. A 2-3/16 slice gives 23 per panel.
5. **Glue-up #1 width (strip stack):** `W + 1/4`. Bordered boards: the strips add up to exactly this. Plain (one wood) boards: round up to the next 1/2" so the panel can be all standard rips (for example 18-1/4 → 18-1/2); if no standard layout breaks the seams at that width, go up another 1/2" (max +1") before using odd sizes. The extra trims off.
6. **Glue-up #2 size:** `(W + 1/4) × (layers × 1.6875) × slice`. Trim to W × L and flatten to T.

## 4. Pattern panel layout (border plus interior)

For a bordered board with offset (brick) seams, one pattern panel makes every interior row:

- Panel strips, edge to edge: `[border A] [interior pieces …] [border B]`.
- **Row A** is the slice as cut. **Row B** is the same slice flipped end for end. Rows alternate A, B, A, B.
- Make border A wider than border B. Flipping alternates which side gets the wide border, and that creates the stepped "teeth" on the long sides, like The Chef.
- **Finished border width** = strip width − 1/8. The 1/4" oversize is split across the two edges. So for a 1-1/2" finished border, the strip is 1-5/8.
- The interior pieces fill the rest: `sum(interior) = W + 1/4 − borderA − borderB`.
- **End rows:** a separate solid-border panel at the same width W + 1/4, from standard rips (4" strips, the last one takes the extra 1/4"). It gives one full border row at each end of the board, so 2 per board.

Rows per board: 2 end rows (solid border) + `layers − 2` pattern rows.

## 5. Seam-break check

Mitchell always breaks the seams so pieces in neighboring rows don't line up.

1. Seam positions for row A: the running sum of the strip widths, measured from the edge.
2. Seam positions for row B (flipped): `(W + 1/4) − each A seam`.
3. For every seam in row A, find the distance to the nearest seam in row B, skipping border-seam-to-border-seam pairs (those are the intended teeth).
4. **Min break** = the smallest of those distances. Pass if it's 1-1/2" or more. Under 1" is a fail. Show it on the sheet.
5. The border-to-border offset (border A − border B) is the tooth depth.

**Calculator feature (both plain and bordered):** search splits from the standard rip sizes first (as many pieces as the width needs). **If any standard-rip layout passes the seam check, only standard-rip layouts are shown.** Only when none passes does it fall back to 1/2" steps with 2 to 4 pieces. Plain boards check every seam (no border teeth) and lay out A, B, A, B with B flipped. Rank passing layouts by fewest pieces (plain), then roundest numbers and pieces closest in size, then the larger min break. Show the top 3 with a to-scale preview, because Mitchell likes to see it before he picks; the guys can also type their own pieces.

## 6. Counts

- Pattern slices needed = `N × (layers − 2)`.
- Pattern panels = `ceil(pattern slices / slices per panel)` (+ any extra panels).
- End-row slices needed = `N × 2`.
- Solid border panels = `ceil(end slices / slices per panel)`.
- **Boards the slices cover** = `min(floor(pattern panels × slices per panel / (layers − 2)), floor(border panels × slices per panel / 2))`. Shown as "spares = covered − N".

## 7. Strip cut list and lumber

- Each strip is 51" long × 1-11/16" thick × its width. Rip it 1/8" over, then plane to the final width (cut list shows "Rip at" and "Plane to").
- Quantity per strip width = strips of that width per panel × panels.
- Net board feet per species = `Σ((width + 1/8) × 51 × 1.6875) / 144`.
- Lumber to pull = net × (1 + waste factor), in 8/4 stock.

## 8. What the job sheet shows

1. Header: order number / customer, wood, due date.
2. Big numbers: boards ordered, panels (pattern + solid), layers per board, boards covered and spares.
3. Rendering of the finished board (top view, end grain, to scale).
4. Glue-up #1 drawing: the panel to scale with labeled strips and numbered slice lines (and the solid end-row panel).
5. One slice rolled 90°, end grain up.
6. Glue-up #2 drawing: rows labeled (E, A, B, …, E), the trim line.
7. Steps, seam-break result, strip cut list and lumber totals.
8. Notes: engraving details and any holds.

---

## Worked example: Whitewood #3659 (as built)

- Inputs: 25 boards, 12 × 18 × 2, walnut border, cherry interior.
- Layers: ceil(18.25 / 1.6875) = 11, so 18-9/16" long. That's 2 walnut end rows + 9 pattern rows.
- Built with a 2-5/16 slice (22 per panel) before the Dec 9 standard of 2-3/16 (23 per panel).
- Panel width 12-1/4.
- Pattern panel: walnut 1-5/8 | cherry 3-1/2 | cherry 4 | cherry 2 | walnut 1-1/8 = 12-1/4.
  - Row A seams: 1-5/8, 5-1/8, 9-1/8, 11-1/8
  - Row B seams: 1-1/8, 3-1/8, 7-1/8, 10-5/8
  - Min break is 1-1/2", a pass. Tooth depth is 1/2".
  - Finished border: 1-1/2" and 1".
- Pattern slices: 25 × 9 = 225, which needs 11 panels. We built 12 panels (264 slices) to cover 29 boards.
- End slices: 25 × 2 = 50, which needs 3 solid walnut panels (66 slices).

**Rejected layout, as a test case:** walnut 1-5/8 | cherry 4 | cherry 4 | cherry 1-1/2 | walnut 1-1/8. Min break 1" (under the 1-1/2" target), so it is rejected.

**With today's settings** the calculator's first standard-rip layout for this board is walnut 1-5/8 | cherry 1-1/2 | 4 | 4 | walnut 1-1/8 (min break 2").

## Test cases for the calculator

| Board | Layers | Slice | Glue-up #1 width |
|---|---|---|---|
| 12×18×2 | 11 | 2-3/16 (23/panel) | 12-1/4 |
| 36×36×2 | 22 | 2-3/16 (23/panel) | 36-1/4 |
| 37.5×22×1.25 | 23 along the 37.5" side | 1-5/8 (31/panel) | 22-1/4 |
| 16×20×2 | 12 (exactly 20-1/4) | 2-3/16 | 16-1/4 |

Note: the earlier 37.5×22 and 36×36 build sheets used 1" of width oversize. The 1/4" rule (Dec 9, 2026) replaces that.
