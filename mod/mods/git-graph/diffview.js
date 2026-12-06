// The diff body: fixed-height rows of monospace text (so a pointer position is a character), with a selection you
// can drag, double-click (word) or triple-click (line), copy with Cmd+C, and right-click for Copy / Ask AI.
import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { openOverlay } from "herdr";
import { menuFor, menuHeight } from "./git.js";
import { CHARW, wrapCols, visualRows, rangeIn, selectedLines, selectedText, wordAt, lineAt, isEmpty, changeMap } from "./selection.js";

export const STRIP_W = 14; // the overview strip: the diff's only scrollbar, with the changes marked along it
export const STRIP_PAD = STRIP_W + 4;

const GUTTER = 34, GAP = 10, PAD = 8;

// info the Ask popup needs: which file, where it lives, which side.
const askInfo = (g, side) => {
  const c = g.commits[g.index.get(g.selected)], path = g.diff.path, hash = g.selected;
  const where = c?.uncommitted ? (g.diff.section === "staged" ? "in my staged changes" : "in my unstaged changes")
    : g.cmp === hash ? `compared with the working directory (commit \`${hash.slice(0, 9)}\`)` : `at commit \`${hash.slice(0, 9)}\``;
  const hint = c?.uncommitted ? "If you need more background, look at `git diff` and read the whole file." : `If you need more background, look at the whole commit with \`git show ${hash.slice(0, 9)}\` and read the whole file.`;
  return { path, where, hint, side: g.sbs === false ? null : side === "r" ? "After" : "Before" };
};

// The text under the selection, for Cmd+C or the menu.
export function selectionText(g) {
  const v = g.diffView;
  return v && g.sel ? selectedText(v.rows, v.sbs, g.sel) : "";
}

export function diffBody(g, t, mono, o) {
  const { rows, sbs, wrap, room, hw, rowH } = o;
  const textW = (sbs ? hw : room) - GUTTER - GAP - PAD, cols = wrapCols(textW);
  const key = `${o.tag ?? ""}|${g.diff.path}|${g.diff.section}|${g.selected}|${rows.length}|${sbs}|${wrap}|${cols}`;
  if (g._vr?.key !== key) { const vrows = visualRows(rows, sbs, cols, wrap); g._vr = { key, vrows, map: changeMap(vrows) }; g.hunkAt = null; }
  const vrows = g._vr.vrows, map = g._vr.map, cur = g.hunkAt != null ? map.ranges[g.hunkAt] : null;
  g.diffView = { rows, sbs };
  const selBg = t.accent + "66", Wc = Math.round(g.diff.width), shift = !wrap && sbs; // split + not wrapping: the text slides inside each half

  // Rows of a virtual list can't hold handlers, so the container takes them and finds the row from the pointer
  // position and how far the list has scrolled.
  const hit = (e) => {
    const x = (e.local_position?.x ?? 0) / g.unit(), y = (e.local_position?.y ?? 0) / g.unit();
    const i = Math.floor((y + (g.diffScroll?.offset?.().y ?? 0)) / rowH), v = vrows[i];
    if (!v || v.whole) return null;
    const side = sbs ? (x < hw ? "l" : "r") : "u", c = sbs ? (side === "l" ? v.left : v.right) : v.u;
    if (!c || c.filler) return null;
    const textX = x - (side === "r" ? hw + 1 : 0) - GUTTER - GAP + (wrap ? 0 : g.hx);
    return { side, c, ri: v.ri, col: (c.off ?? 0) + Math.max(0, Math.min(c.text.length, Math.round(textX / CHARW))) };
  };
  const inSel = (ri, col) => { const r = g.sel && rangeIn(rows, sbs, g.sel, ri); return Boolean(r) && col >= r[0] && col < r[1]; };

  const begin = (h, e, cx) => {
    const text = lineAt(rows, sbs, h.side, h.ri)?.text ?? "";
    g.handle.focus();
    if (e.click_count >= 3) g.sel = { side: h.side, a: { ri: h.ri, col: 0 }, h: { ri: h.ri, col: text.length }, dragging: false };
    else if (e.click_count === 2) { const [a, b] = wordAt(text, h.col); g.sel = { side: h.side, a: { ri: h.ri, col: a }, h: { ri: h.ri, col: b }, dragging: false }; }
    else g.sel = { side: h.side, a: { ri: h.ri, col: h.col }, h: { ri: h.ri, col: h.col }, dragging: true };
    cx.notify();
  };
  const drag = (e, cx) => {
    const s = g.sel;
    if (!s?.dragging) return;
    const h = hit(e);
    if (!h || h.side !== s.side) return;
    if (s.h.ri !== h.ri || s.h.col !== h.col) { s.h = { ri: h.ri, col: h.col }; cx.notify(); }
  };
  const menu = (h, cx) => {
    if (isEmpty(g.sel) || g.sel.side !== h.side || !inSel(h.ri, h.col)) {
      const text = lineAt(rows, sbs, h.side, h.ri)?.text ?? "";
      g.sel = { side: h.side, a: { ri: h.ri, col: 0 }, h: { ri: h.ri, col: text.length }, dragging: false };
    }
    const lines = selectedLines(rows, sbs, g.sel), text = selectedText(rows, sbs, g.sel);
    if (!text && !lines.length) return;
    const target = { kind: "selection", text, lines, info: askInfo(g, h.side), commit: { hash: "", parents: [], subject: "" } };
    const items = menuFor(target, g.ctx);
    openOverlay({ mod: "git-graph", kind: "popup", at: "pointer", width: 280, height: menuHeight(items), props: { role: "menu", target, ctx: g.ctx } });
    cx.notify();
  };
  // The container of the list (not a row), carrying the pointer handlers.
  const pane = () => div().id(`${g.diffId}-x`).size_full().overflow_hidden()
    .on_mouse_down("left", (e, cx) => { const h = hit(e); if (h) { cx.stop_propagation(); begin(h, e, cx); } })
    .on_mouse_down("right", (e, cx) => { const h = hit(e); if (h) { cx.stop_propagation(); menu(h, cx); } })
    .on_mouse_move((e, cx) => drag(e, cx));

  // One chunk of text, with the selected part painted.
  const textEl = (side, c, ri, i) => {
    const r = g.sel && g.sel.side === side ? rangeIn(rows, sbs, g.sel, ri) : null, len = c.text.length, off = c.off ?? 0;
    const clip = (range) => (range ? [Math.max(range[0], off) - off, Math.min(range[1], off + len) - off] : null);
    const sel = clip(r), chg = clip(c.hl), hasSel = sel && sel[1] > sel[0], hasChg = chg && chg[1] > chg[0];
    let line;
    if (hasSel || hasChg) {
      // cut the text where the selection or the changed part starts or ends, and colour each piece
      const cuts = [...new Set([0, len, ...(hasSel ? sel : []), ...(hasChg ? chg : [])].map((x) => Math.max(0, Math.min(len, x))))].sort((a, b) => a - b);
      const strong = (c.kind === "-" ? t.ansi1 : t.ansi2) + "88";
      line = h_flex().whitespace_nowrap().children(cuts.slice(0, -1).map((a, k) => {
        const b = cuts[k + 1], isSel = hasSel && a >= sel[0] && b <= sel[1], isChg = hasChg && a >= chg[0] && b <= chg[1];
        return div().when(isSel, (e) => e.bg(selBg)).when(!isSel && isChg, (e) => e.bg(strong)).child(c.text.slice(a, b));
      }));
    } else line = div().whitespace_nowrap().child(c.text || " ");
    return div().flex_1().min_w(0).h_full().overflow_hidden().cursor_text()
      .child(shift ? div().w(Wc).ml(-g.hx).child(line) : line);
  };
  const cell = (side, c, ri, color, i) => {
    const real = c && !c.filler;
    return h_flex().w(hw).flex_none().h(rowH).gap(GAP).overflow_hidden()
      .when(c && c.kind !== " ", (e) => e.bg(color + "40")).when(!c, (e) => e.bg(t.raised))
      .child(div().w(GUTTER).flex_none().text_right().text_color(t.dim).child(real && c.first ? String(c.number) : ""))
      .child(real ? textEl(side, c, ri, i) : div().flex_1());
  };
  const hunk = (r) => div().w_full().px(12).h(rowH).flex_none().truncate().bg(t.raised).text_color(t.dim).child(r.text);
  const edge = (i) => (cur && i >= cur.start && i <= cur.end ? t.accent : t.background);
  const rowEl = (v, i) => {
    if (v.whole) return hunk(v.whole);
    if (sbs) return h_flex().w_full().h(rowH).flex_none().border_l(2).border_color(edge(i)).child(cell("l", v.left, v.ri, t.ansi1, i)).child(div().w(1).flex_none().bg(t.border)).child(cell("r", v.right, v.ri, t.ansi2, i));
    const c = v.u;
    return h_flex().w_full().h(rowH).flex_none().gap(GAP).border_l(2).border_color(edge(i)).when(c.kind === "+", (e) => e.bg(t.ansi2 + "40")).when(c.kind === "-", (e) => e.bg(t.ansi1 + "40"))
      .child(div().w(GUTTER).flex_none().text_right().text_color(t.dim).child(c.first && c.number !== undefined ? String(c.number) : ""))
      .child(textEl("u", c, v.ri, i));
  };
  const list = v_virtual_list(g.diffId, vrows.length, rowH, (i) => String(i), (range) => vrows.slice(range.start, range.end).map((v, k) => rowEl(v, range.start + k))).track_scroll(g.diffScroll).size_full();

  const strip = (bottom) => overview(g, t, map, vrows.length, rowH, bottom);
  if (wrap) return div().flex_1().min_h(0).relative().font_family(mono).text_size(11).child(div().size_full().pr(STRIP_PAD).child(pane().child(list))).child(strip(0));

  // Not wrapping: sideways scrolling is ours (one shared offset hx), with a bar under each half.
  const view = sbs ? hw - GUTTER - GAP : room, W = sbs ? Wc : Math.max(room, Wc), max = Math.max(0, W - view);
  g.hx = Math.max(0, Math.min(max, g.hx ?? 0));
  const bar = (id, width) => {
    const thumbW = Math.max(30, Math.round(width * view / W)), travel = Math.max(1, width - thumbW), x = max ? Math.round(g.hx / max * travel) : 0;
    return div().id(id).relative().w(width).h_full().flex_none().bg(t.raised)
      .on_mouse_down("left", (ev, cx) => { cx.stop_propagation(); g.drag = { axis: "h", x: ev.position.x, from: g.hx, max, ratio: max / travel }; })
      .child(div().id(`${id}-thumb`).absolute().top(2).left(x).w(thumbW).h(8).rounded(4).bg(t.dim).hover((el) => el.bg(t.muted)).cursor_pointer());
  };
  const wheel = (ev, cx) => {
    // Sideways only when the gesture is clearly sideways (or Shift is held): a trackpad's small sideways wobble while
    // scrolling down must not swallow the vertical scroll.
    const dy = ev.delta.y, dx = ev.modifiers?.shift ? dy : Math.abs(ev.delta.x) > Math.abs(dy) * 1.5 ? ev.delta.x : 0;
    if (!dx || !max) return;
    g.hx = Math.max(0, Math.min(max, Math.round(g.hx - dx)));
    cx.stop_propagation(); cx.notify();
  };
  return div().flex_1().min_h(0).relative().font_family(mono).text_size(11)
    .child(div().size_full().pr(STRIP_PAD).child(sbs ? pane().on_scroll_wheel(wheel).child(list) : pane().on_scroll_wheel(wheel).child(div().w(W).h_full().ml(-g.hx).child(list))))
    .child(strip(max > 0 ? 12 : 0))
    .when(max > 0, (el) => el.child(h_flex().id("graph-hbar").absolute().left(0).right(0).bottom(0).h(12).border_t(1).border_color(t.border)
      .children(sbs ? [bar("graph-hbar-l", hw), div().w(1).h_full().flex_none().bg(t.border), bar("graph-hbar-r", hw)] : [bar("graph-hbar-u", room)])));
}

// The overview strip, as in GitKraken: the whole file as one narrow column with red and green where it changes. It is
// also the diff's scrollbar: Herdr's own bar runs over the marks, so dragging follows the mouse exactly (even off the
// strip) and the wheel works as ever. No timer, no redraws of our own while you scroll.
function overview(g, t, map, N, rowH, bottom) {
  const pct = (row) => `${(row / N * 100).toFixed(3)}%`;
  const mark = (r) => {
    const top = pct(r.start), h = `${Math.max(0.25, (r.end - r.start + 1) / N * 100).toFixed(3)}%`;
    const bar = (color, left, w) => div().absolute().top(top).left(left).w(w).h(h).min_h(2).bg(color);
    return r.del && r.add ? [bar(t.ansi1, 0, 7), bar(t.ansi2, 7, 7)] : [bar(r.del ? t.ansi1 : t.ansi2, 0, STRIP_W)];
  };
  return div().id("dv-overview").absolute().right(0).top(0).bottom(bottom).w(STRIP_W).bg(t.raised).border_l(1).border_color(t.border)
    .children(N >= 2 ? map.ranges.flatMap(mark) : [])
    .child(Scrollbar.vertical(g.diffId).mode("always").viewport_from_layout().absolute().inset_0());
}
