// Interactive rebase (props { role: "rebase", ctx, base, short, count }): the commits after `base`, newest on top,
// each with an action (pick, reword, squash, fixup, drop) and arrows to reorder. Start runs `git rebase -i`.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme } from "herdr";
import { perform } from "./act.js";

const ACTIONS = ["pick", "reword", "squash", "fixup", "drop"];
const HINT = { pick: "keep as is", reword: "change the message", squash: "meld into the commit below, keep both messages", fixup: "meld into the commit below, drop its message", drop: "remove it" };

export class Rebase {
  init(cx) {
    const { ctx, count } = props();
    // The chain runs newest first: the first `count` entries are the commits after the base.
    this.items = ctx.chain.slice(0, count).map((c) => ({ hash: c.h, subject: c.s ?? c.h.slice(0, 9), action: "pick", message: c.s ?? "", input: null }));
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.error = null; this.busy = false;
  }

  cycle(i, cx) {
    const it = this.items[i];
    it.action = ACTIONS[(ACTIONS.indexOf(it.action) + 1) % ACTIONS.length];
    if (it.action === "reword" && !it.input) {
      it.input = InputState.new({ value: it.message });
      it.input.on("change", (_e, cx) => { it.message = it.input.value(); cx.notify(); });
    }
    this.error = null; cx.notify();
  }

  move(i, step, cx) {
    const j = i + step;
    if (j < 0 || j >= this.items.length) return;
    [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
    this.error = null; cx.notify();
  }

  start(cx) {
    if (this.busy) return;
    const { ctx, base, overlay } = props();
    // The list is newest first; git wants the oldest first.
    const todo = [...this.items].reverse().map((it) => ({ action: it.action, hash: it.hash, message: it.message }));
    this.busy = true; this.error = null;
    cx.spawn(async (cx) => {
      const r = await perform({ type: "interactiveRebase", base, todo }, {}, ctx, { toast: false });
      this.busy = false;
      if (r.ok) closeOverlay(overlay); else { this.error = r.message; cx.notify(); }
    });
    cx.notify();
  }

  render() {
    const t = theme(), { short, count } = props();
    const color = (a) => (a === "drop" ? t.ansi1 : a === "pick" ? t.muted : t.accent);
    const small = (id, text, on, fn) => div().id(id).w(22).h(22).flex_none().flex().items_center().justify_center().rounded(5).text_color(on ? t.muted : t.dim)
      .when(on, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(fn)).child(text);
    const button = (id, text, primary, fn) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(fn).child(text);
    return v_flex().id("git-graph-rebase").track_focus(this.handle).size_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .on_key_down((e, cx) => { if (e.key !== "escape") return; closeOverlay(props().overlay); cx.stop_propagation(); })
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(`Interactive Rebase: ${count} ${count === 1 ? "child" : "children"} of ${short}`)).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(6).pb(8).text_size(11.5).text_color(t.dim).child("Click an action to change it, arrows to reorder. Newest on top. Squash and fixup melt a commit into the one below it."))
      .child(v_flex().id("git-graph-rebase-list").flex_1().min_h(0).overflow_y_scrollbar().gap(4)
        .children(this.items.map((it, i) => v_flex().id(`gr-${it.hash}`).flex_none().gap(4)
          .child(h_flex().h(34).px(8).gap(8).items_center().rounded(7).bg(t.raised).border_1().border_color(t.border)
            .child(h_flex().id(`gr-act-${i}`).w(66).h(22).flex_none().items_center().justify_center().rounded(5).border_1().border_color(color(it.action)).text_size(11).text_color(color(it.action))
              .cursor_pointer().tooltip(HINT[it.action]).on_click((_e, cx) => this.cycle(i, cx)).child(it.action))
            .child(div().flex_1().min_w(0).truncate().text_color(it.action === "drop" ? t.dim : t.foreground).child(it.subject))
            .child(div().flex_none().text_size(11).text_color(t.dim).font_family("monospace").child(it.hash.slice(0, 9)))
            .child(small(`gr-up-${i}`, "↑", i > 0, (_e, cx) => this.move(i, -1, cx)))
            .child(small(`gr-dn-${i}`, "↓", i < this.items.length - 1, (_e, cx) => this.move(i, 1, cx))))
          .when(it.action === "reword" && Boolean(it.input), (e) => e.child(Input.new(it.input).h(32).px(10).rounded(8).border_1().border_color(t.accent).bg(t.background).text_size(12).text_color(t.foreground))))))
      .when(Boolean(this.error), (e) => e.child(div().pt(10).text_size(12).text_color(t.ansi1).child(this.error)))
      .child(h_flex().pt(14).gap(8).justify_end()
        .child(button("gr-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
        .child(button("gr-start", this.busy ? "Working…" : "Start Rebase", true, (_e, cx) => this.start(cx))));
  }
}
