// The search popup (props { role: "search", ctx }): type to find commits by message, author, hash or a file
// they touched; a click (or Enter) picks the commit in the graph.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, exec, setShared, settings } from "herdr";
import { READ } from "./git.js";
import { ago } from "./graph.js";
import { icon } from "./menu.js";
import { svg } from "gpui-kit";

const SCOPE = ["--branches", "--tags", "--remotes", "--ignore-missing", "HEAD"];
const FORMAT = "--format=%H%x1f%an%x1f%at%x1f%s";
const MAX = 60;
const globEscape = (q) => q.replace(/[*?[\\]/g, (c) => `\\${c}`);

export class Search {
  init(cx) {
    this.ctx = props().ctx;
    this.results = []; this.at = 0; this.busy = false; this.ran = ""; this.token = 0;
    this.input = InputState.new({ value: "" });
    this.input.on("change", (_e, cx) => this.later(cx));
    this.input.on("submit", (_e, cx) => this.choose(this.at, cx));
    this.handle = cx.focus_handle();
    this.input.focus();
    cx.timer.after(400, () => this.input.focus());
  }

  later(cx) {
    const mine = ++this.token;
    cx.timer.after(220, (cx) => { if (mine === this.token) this.run(cx); });
  }

  run(cx) {
    const q = this.input.value().trim();
    if (q === this.ran) return;
    this.ran = q;
    if (q.length < 2) { this.results = []; this.busy = false; cx.notify(); return; }
    const { root, on } = this.ctx, mine = ++this.token;
    this.busy = true; cx.notify();
    const git = (args) => exec("git", [...READ, ...args], { cwd: root, on }).catch(() => ({ code: 1, stdout: "" }));
    const log = (...filter) => git(["log", ...SCOPE, "-n", String(MAX), FORMAT, ...filter]);
    cx.spawn(async (cx) => {
      const [msg, who, file, sha] = await Promise.all([
        log("-i", "-F", `--grep=${q}`), log("-i", "-F", `--author=${q}`), log("--", `:(icase)*${globEscape(q)}*`),
        /^[0-9a-f]{4,40}$/i.test(q) ? git(["log", "-n", "1", FORMAT, "--no-walk", `${q}^{commit}`]) : { code: 1, stdout: "" }]);
      if (mine !== this.token) return;
      const found = new Map();
      for (const [kind, r] of [["hash", sha], ["message", msg], ["author", who], ["file", file]]) {
        if (r.code !== 0) continue;
        for (const line of r.stdout.split("\n").filter(Boolean)) {
          const [hash, author, time, subject] = line.split("\x1f");
          if (!/^[0-9a-f]{40,64}$/.test(hash)) continue;
          const hit = found.get(hash) ?? { hash, author, time: Number(time), subject, kinds: [] };
          if (!hit.kinds.includes(kind)) hit.kinds.push(kind);
          found.set(hash, hit);
        }
      }
      this.results = [...found.values()].sort((a, b) => b.time - a.time).slice(0, MAX);
      this.at = 0; this.busy = false;
      cx.notify();
    });
  }

  choose(i, cx) {
    const hit = this.results[i];
    if (!hit) return;
    setShared("git-graph.reveal", { root: this.ctx.root, hash: hit.hash, at: Date.now() });
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme(), mono = settings().font_family ?? "JetBrains Mono", q = this.input.value().trim();
    const rows = this.results.map((r, i) => h_flex().id(`gs-${i}`).flex_none().px(12).py(6).gap(10).items_center().cursor_pointer().when(i === this.at, (e) => e.bg(t.selected))
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.choose(i, cx))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(12.5).child(r.subject))
        .child(h_flex().gap(8).items_center().text_size(11).text_color(t.dim)
          .child(div().font_family(mono).text_color(t.accent).child(r.hash.slice(0, 9)))
          .child(div().min_w(0).truncate().child(r.author))
          .child(div().flex_none().child(ago(r.time)))))
      .child(div().flex_none().text_size(10.5).text_color(t.muted).child(r.kinds.join(" · "))));
    return v_flex().id("git-graph-search").track_focus(this.handle).size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "down") this.at = Math.min(this.results.length - 1, this.at + 1);
        else if (e.key === "up") this.at = Math.max(0, this.at - 1);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(h_flex().h(44).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(svg(icon("search")).size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h(30).text_size(13).text_color(t.foreground).bg(t.popover)))
      .child(v_flex().id("git-graph-search-results").flex_1().min_h(0).overflow_y_scrollbar().children(rows)
        .when(rows.length === 0, (e) => e.child(div().p(14).text_size(12).text_color(t.dim)
          .child(this.busy ? "Searching…" : q.length < 2 ? "Search messages, authors, commit hashes and file names." : "No commits found."))));
  }
}
