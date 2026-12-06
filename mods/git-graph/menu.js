// The right-click menu, opened as a popup at the pointer with props
// { role: "menu", target, ctx }. Styled like Herdr's own menu.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, notify, theme, run, exec, shared, setShared, openOverlay } from "herdr";
import { menuFor, READ } from "./git.js";
import { readCommitMessage } from "./copy-message.js";
import { perform, openDialog, showChanges } from "./act.js";

// A glyph of this mod, or another mod's icon by its path (Herdr's own Changes icon).
export const icon = (name) => (name.includes("/") ? name : `mods/git-graph/icons/${name}.svg`);

const process_open = () => "open"; // macOS; the mod runs where Herdr runs

export class Menu {
  init(cx) {
    const { target, ctx } = props();
    this.items = menuFor(target, ctx);
    this.at = -1;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(i, cx) {
    const it = this.items[i], { overlay, ctx } = props();
    if (!it || it.separator || this.busy) return;
    const a = it.action;
    if (a.type === "newTab") {
      // As Herdr's + menu: a tab in the selected space, here in the repository.
      closeOverlay(overlay);
      run("tab.new", { folder: a.folder, ...(a.argv ? { name: a.name, argv: a.argv } : {}) });
    } else if (a.type === "openUrl") {
      closeOverlay(overlay);
      cx.open_url(a.url);
    } else if (a.type === "copy") {
      cx.write_to_clipboard(a.text);
      closeOverlay(overlay);
      notify({ title: "Copied", body: a.text.length > 90 ? `${a.text.slice(0, 90)}\u2026 (${a.text.length} characters)` : a.text, level: "success", timeout: 2000 });
    } else if (a.type === "remoteView") {
      // Hide / Solo / Pin: what the graph shows of each remote or branch, kept in one shared setting every graph reads.
      const rv = { hide: [], solo: null, hideRefs: [], soloRef: null, pins: [], ...(shared("git-graph.remoteView") ?? {}) };
      const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
      if (a.op === "hide") rv.hide = toggle(rv.hide, a.remote);
      else if (a.op === "solo") { rv.solo = rv.solo === a.remote ? null : a.remote; rv.soloRef = null; }
      else if (a.op === "hideRef") rv.hideRefs = toggle(rv.hideRefs, a.ref);
      else if (a.op === "soloRef") { rv.soloRef = rv.soloRef === a.ref ? null : a.ref; rv.solo = null; }
      else if (a.op === "pin") rv.pins = toggle(rv.pins, a.ref);
      setShared("git-graph.remoteView", rv);
      closeOverlay(overlay);
    } else if (a.type === "askAI") {
      closeOverlay(overlay);
      openOverlay({ mod: "git-graph", kind: "dialog", width: 560, height: 560, props: { role: "ask", info: a.info, lines: a.lines } });
    } else if (a.type === "editMessage") {
      // Edited in place in the details panel, like clicking the message there.
      setShared("git-graph.editMsg", { root: ctx.root, hash: a.hash, at: Date.now() });
      closeOverlay(overlay);
    } else if (a.type === "compareWorking") {
      setShared("git-graph.compare", { root: ctx.root, hash: a.hash, at: Date.now() });
      closeOverlay(overlay);
    } else if (a.type === "interactiveRebase") {
      closeOverlay(overlay);
      openOverlay({ mod: "git-graph", kind: "dialog", width: 640, height: Math.min(640, 190 + a.count * 40), props: { role: "rebase", ctx, base: a.base, short: a.short, count: a.count } });
    } else if (a.type === "pushPr") {
      this.busy = i;
      cx.spawn(async (cx) => {
        const r = await perform({ type: "push", name: a.name }, { remote: a.remote, upstream: true }, ctx);
        if (r.ok) cx.open_url(a.url);
        closeOverlay(overlay);
        cx.notify();
      });
    } else if (a.type === "copyDiff") {
      this.busy = i;
      cx.spawn(async (cx) => {
        const args = [...READ, "diff", ...(a.section === "staged" ? ["--cached"] : ["HEAD"]), "--", ...a.paths];
        const r = await exec("git", args, { cwd: ctx.root, on: ctx.on }).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
        if (r.code === 0 && r.stdout.trim()) { cx.write_to_clipboard(r.stdout); closeOverlay(overlay); notify({ title: "Patch copied", body: "Paste it into a file, or `git apply` it.", level: "success", timeout: 3000 }); }
        else { this.busy = null; notify({ title: "Nothing to put in a patch", body: r.stderr || "These changes are new files git doesn't track yet: stage them first.", level: "warning" }); cx.notify(); }
      });
    } else if (a.type === "openPath") {
      closeOverlay(overlay);
      exec(process_open(), [a.path], { cwd: ctx.root, on: ctx.on }).catch(() => {});
    } else if (a.type === "copyPatch") {
      this.busy = i;
      cx.spawn(async (cx) => {
        const r = await exec("git", [...READ, "format-patch", "-1", "--stdout", a.hash], { cwd: ctx.root, on: ctx.on }).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
        if (r.code === 0) { cx.write_to_clipboard(r.stdout); closeOverlay(overlay); notify({ title: "Patch copied", body: "Paste it into a file, or `git apply` it.", level: "success", timeout: 3000 }); }
        else { this.busy = null; notify({ title: "Couldn't make the patch", body: r.stderr, level: "error" }); cx.notify(); }
      });
    } else if (a.type === "copyMessage") {
      this.busy = i;
      cx.spawn(async (cx) => {
        const result = await readCommitMessage(a.hash, ctx, exec);
        if (result.ok) { cx.write_to_clipboard(result.text); closeOverlay(overlay); notify({ title: "Commit message copied", level: "success", timeout: 2000 }); }
        else { this.busy = null; notify({ title: "Couldn't copy commit message", body: result.message, level: "error" }); cx.notify(); }
      });
    } else if (a.type === "showChanges") {
      closeOverlay(overlay);
      showChanges();
    } else if (openDialog(a, ctx)) {
      closeOverlay(overlay);
    } else {
      // Runs here, then closes: a closed popup's tasks would be cancelled.
      this.busy = i;
      cx.spawn(async (cx) => { await perform(a, {}, ctx); closeOverlay(overlay); cx.notify(); });
    }
    cx.notify();
  }

  move(step) {
    const n = this.items.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.at + step * k + n * 2) % n;
      if (!this.items[i].separator) { this.at = i; return; }
    }
  }

  render(cx) {
    const t = theme();
    return v_flex().id("git-graph-menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.move(1);
        else if (e.key === "up") this.move(-1);
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(this.items.map((it, i) => it.separator
        ? div().mx(7).my(4).h(1).flex_none().bg(t.border)
        : h_flex().id(`gm-${i}`).h(30).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer()
          .text_color(it.action.type.startsWith("delete") ? t.ansi1 : t.foreground)
          .when(i === this.at || this.busy === i, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.choose(i, cx))
          // An agent's own icon keeps its colors when it isn't drawn tinted.
          .child(it.image ? image(it.icon).size(14).flex_none() : svg(icon(it.icon)).size(14).flex_none().text_color(it.action.type.startsWith("delete") ? t.ansi1 : t.muted))
          .child(div().flex_1().min_w(0).truncate().child(this.busy === i ? "Working…" : it.label))));
  }
}
