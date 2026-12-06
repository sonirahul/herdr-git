// The file viewer around the diff, as GitKraken has it: a header (status, path, encoding, close), a toolbar (Edit in
// Working Directory, File View | Diff View, Blame, History, previous / next change, Inline | Split, Hunks | Whole file,
// ignore whitespace, wrap), and the views behind it: the whole file, blame, and the file's history.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, readTextFile, setShared, notify, window } from "herdr";
import { READ } from "./git.js";
import { parseBlame, parseHistory, stepChange } from "./selection.js";
import { diffArgs, diffRows } from "./git.js";

const short = (s) => String(s).slice(0, 9);
const icon = (name) => `mods/git-graph/icons/${name}.svg`;
const ago = (sec) => { const d = Math.max(0, Date.now() / 1000 - sec); return d < 3600 ? `${Math.max(1, Math.floor(d / 60))}m` : d < 86400 ? `${Math.floor(d / 3600)}h` : d < 86400 * 60 ? `${Math.floor(d / 86400)}d` : d < 86400 * 730 ? `${Math.floor(d / 86400 / 30)}mo` : `${Math.floor(d / 86400 / 365)}y`; };
const ZERO = /^0+$/;

export function initViewer(g, cx) {
  g.dv = { mode: "diff", overlay: null, full: false, ws: false }; g.dvData = null; g.hunkAt = null;
}

// ---- data: the whole file, its blame, its history -------------------------------------------------------------
export function loadView(g, cx) {
  const v = g.dv, kind = v.overlay ?? (v.mode === "file" ? "file" : null);
  if (!kind || !g.diff || !g.selected) return;
  const commit = g.commits[g.index.get(g.selected)], path = g.diff.path, section = g.diff.section, hash = g.selected;
  const key = `${kind}|${path}|${hash}|${section}`;
  if (g.dvData?.key === key) return;
  g.dvData = { key, state: "loading" };
  const git = (args) => exec("git", [...READ, ...args], { cwd: g.root, on: g.on });
  cx.spawn(async (cx) => {
    let data;
    try {
      if (kind === "file") {
        // The whole file with this commit's changes marked: red for what it removed, green for what it added.
        const view = ["-U100000", ...(v.ws ? ["-w"] : [])], opts = ["--no-color", "--no-ext-diff", "--no-textconv", ...view];
        const plain = (text, mark) => text.replace(/\n$/, "").split("\n").slice(0, 50000).map((l, i) => ({ kind: mark, number: i + 1, text: l }));
        if (commit?.uncommitted && g.diff.untracked) {
          const text = await readTextFile(`${g.root}/${path}`, { on: g.on }).catch(() => null);
          if (text === null) throw new Error("This file is not in the working directory (it was deleted).");
          data = { state: "ready", rows: plain(text, "+") };
        } else {
          const args = commit?.uncommitted && section === "staged" ? ["diff", "--cached", ...opts, "--", path]
            : commit?.uncommitted ? ["diff", ...opts, "--", path]
            : g.cmp === hash ? ["diff", ...opts, hash, "--", path] : diffArgs(commit, path, view);
          const r = await git(args);
          if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Couldn't read the file.");
          let rows = diffRows(r.stdout, 50000)?.filter((x) => x.kind !== "@");
          if (!rows) { // not changed here: just the file
            const s = await git(["show", commit?.uncommitted ? `:${path}` : `${hash}:${path}`]);
            if (s.code !== 0) throw new Error("This file does not exist at this commit (it was deleted).");
            if (s.stdout.includes("\0")) throw new Error("A binary file: nothing to show as text.");
            rows = plain(s.stdout, " ");
          }
          data = { state: "ready", rows };
        }
      } else if (kind === "blame") {
        const r = await git(["blame", "--line-porcelain", ...(commit?.uncommitted ? [] : [hash]), "--", path]);
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Couldn't blame this file.");
        const rows = parseBlame(r.stdout); let band = 0, last = null;
        for (const row of rows) { if (row.sha !== last) { band++; row.first = true; last = row.sha; } row.band = band % 2; }
        data = { state: "ready", rows };
      } else {
        const r = await git(["log", "--follow", "-n", "300", "--format=%H%x1f%an%x1f%at%x1f%s", commit?.uncommitted ? "HEAD" : hash, "--", path]);
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Couldn't read the history.");
        data = { state: "ready", rows: parseHistory(r.stdout) };
      }
    } catch (e) { data = { state: "error", error: String(e?.message ?? e) }; }
    if (g.dvData?.key === key) { g.dvData = { key, ...data }; if (data.rows && kind === "file") g.diff = { ...g.diff, width: data.rows.reduce((w, r) => Math.max(w, r.text.length * 7.4 + 90), 300) }; }
    cx.notify();
  });
}

// The arrows walk through the changes. The current one gets an accent edge in the diff and a counter in the toolbar,
// so it is clear it moved even when the whole diff is already on screen.
export function goToChange(g, dir, cx) {
  const ranges = g._vr?.map?.ranges ?? [], sc = g.diffScroll;
  if (!ranges.length) { notify({ title: "No changes in this view", level: "info", timeout: 1800 }); return null; }
  const rowH = 20, top = Math.floor((sc?.offset?.().y ?? 0) / rowH), visible = Math.floor((sc?.viewport_size?.().height ?? 400) / rowH);
  const step = stepChange(ranges, g.hunkAt, top, visible, dir);
  g.hunkAt = step.index;
  if (step.edge) notify({ title: dir > 0 ? "That is the last change" : "That is the first change", level: "info", timeout: 1800 });
  try { sc.scroll_to_item(Math.max(0, ranges[step.index].start - 3), "top"); }
  catch (e) { notify({ title: "Couldn't scroll to the change", body: String(e?.message ?? e), level: "warning" }); }
  cx.notify();
  return step;
}

// A change to the view. Context and whitespace change the diff itself, so that is read again.
export function setDv(g, patch, cx) {
  Object.assign(g.dv, patch);
  g.sel = null; g.hx = 0;
  if ("full" in patch || "ws" in patch) { const f = g.diff, c = g.commits[g.index.get(g.selected)]; if (f && c) g.openDiff(c, { path: f.path, section: f.section, status: f.status, untracked: f.untracked }, cx); }
  else loadView(g, cx);
  cx.notify();
}

// Open this file as it was in another commit (from Blame or History): the graph selects that commit, and its diff of the file opens.
export function openFileAt(g, hash, path, cx) {
  if (!hash || ZERO.test(hash)) return;
  g.wantFile = path; g.dv.overlay = null;
  setShared("git-graph.reveal", { root: g.root, hash, at: Date.now() });
  cx.notify();
}

// ---- header and toolbar --------------------------------------------------------------------------------------
export function viewerHeader(g, t, mono, closeBtn, extraLeft) {
  const d = g.diff, parts = d.path.split("/"), name = parts.pop(), dir = parts.length ? `${parts.join("/")}/` : "";
  const mark = d.status === "A" ? ["+", t.ansi2] : d.status === "D" ? ["−", t.ansi1] : ["●", t.blocked];
  return h_flex().h(36).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
    .when(Boolean(extraLeft), (e) => e.child(extraLeft))
    .child(div().flex_none().text_color(mark[1]).child(mark[0]))
    .child(h_flex().flex_1().min_w(0).font_family(mono).child(div().min_w(0).truncate().text_color(t.dim).child(dir)).child(div().flex_none().text_color(t.foreground).font_semibold().child(name)))
    .child(div().flex_none().text_size(10.5).text_color(t.dim).child("UTF-8"))
    .child(closeBtn);
}

// One line, never wrapping: the buttons shrink with the room. Wide: full labels. Medium: short labels. Small: icons
// only (the name is the tooltip). Very small: the layout choices (hunks / inline) step aside.
export function viewerToolbar(g, t, { sbs, wrap, room }) {
  const v = g.dv, inDiff = v.mode === "diff" && !v.overlay, notes = (txt) => notify({ title: txt, level: "info", timeout: 1800 });
  // measured widths of each style: full labels ~990px, short labels ~760px, icons ~410px, tight ~290px
  const level = room >= 1000 ? "full" : room >= 770 ? "short" : room >= 420 ? "icons" : "tight";
  // a segment: its icon, and its label unless the room is small
  const seg = (id, ic, text, on, fn, tip, round) => h_flex().id(id).h(24).px(text ? 8 : 6).gap(5).items_center().text_size(11.5).cursor_pointer().border_1().border_color(on ? t.accent : t.border)
    .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).hover((s) => s.text_color(t.foreground)).tooltip(tip)
    .when(round === "l", (e) => e.rounded_l(6)).when(round === "r", (e) => e.rounded_r(6)).when(round === "a", (e) => e.rounded(6)).on_click(fn)
    .child(svg(icon(ic)).size(13).flex_none()).when(Boolean(text), (e) => e.child(text));
  const pair = (a, b) => h_flex().flex_none().child(a).child(b);
  const nav = (dir) => (_e, cx) => goToChange(g, dir, cx);
  const editFile = () => exec(window()?.platform === "linux" ? "xdg-open" : "open", [`${g.root}/${g.diff.path}`], { cwd: g.root, on: g.on })
    .then((r) => { if (r.code !== 0) notify({ title: "Couldn't open the file", body: "It may not exist in the working directory.", level: "warning" }); }).catch(() => {});
  const L = (full, short) => (level === "full" ? full : level === "short" ? short : null);
  return h_flex().h(34).flex_none().px(10).gap(5).items_center().overflow_hidden().border_b(1).border_color(t.border)
    .child(h_flex().id("fv-edit").flex_none().h(24).px(level === "full" ? 10 : 6).gap(5).items_center().rounded(6).border_1().border_color(t.accent).bg(t.accent + "1f").text_color(t.accent).text_size(11.5).cursor_pointer()
      .tooltip("Edit in Working Directory: open this file from the working directory in your editor").hover((s) => s.bg(t.accent + "44")).on_click(editFile)
      .child(svg(icon("pencil")).size(13).flex_none()).when(level !== "icons" && level !== "tight", (e) => e.child(level === "full" ? "Edit in Working Directory" : "Edit")))
    .child(pair(seg("fv-file", "file-text", L("File View", "File"), v.mode === "file" && !v.overlay, (_e, cx) => setDv(g, { mode: "file", overlay: null }, cx), "File View: the whole file at this commit", "l"),
      seg("fv-diff", "diff", L("Diff View", "Diff"), v.mode === "diff" && !v.overlay, (_e, cx) => setDv(g, { mode: "diff", overlay: null }, cx), "Diff View: what this commit changed", "r")))
    .child(pair(seg("fv-blame", "user", L("Blame", "Blame"), v.overlay === "blame", (_e, cx) => setDv(g, { overlay: v.overlay === "blame" ? null : "blame" }, cx), "Blame: who last changed each line", "l"),
      seg("fv-history", "history", L("History", "History"), v.overlay === "history", (_e, cx) => setDv(g, { overlay: v.overlay === "history" ? null : "history" }, cx), "History: every commit that changed this file", "r")))
    .when(inDiff || v.mode === "file", (e) => e.child(pair(seg("fv-up", "arrow-up", null, false, nav(-1), "Previous change", "l"), seg("fv-down", "arrow-down", null, false, nav(1), "Next change", "r")))
      .when(g.hunkAt != null && Boolean(g._vr?.map?.ranges?.length) && (level === "full" || level === "short"), (x) => x.child(div().flex_none().text_size(11).text_color(t.dim).child(`${g.hunkAt + 1}/${g._vr.map.ranges.length}`))))
    .when(inDiff, (e) => e
      .when(level !== "tight", (x) => x
        .child(pair(seg("fv-hunks", "list", L("Hunks", "Hunks"), !v.full, (_e, cx) => setDv(g, { full: false }, cx), "Hunks: only the changes, with a little around them", "l"),
          seg("fv-full", "file", L("Whole file", "Full"), v.full, (_e, cx) => setDv(g, { full: true }, cx), "Whole file, with the changes marked", "r")))
        .child(pair(seg("fv-inline", "rows", L("Inline", "Inline"), !sbs, (_e, cx) => { g.sbs = false; g.sel = null; cx.notify(); }, "Inline: one column", "l"),
          seg("fv-split", "columns", L("Split", "Split"), sbs, (_e, cx) => { g.sbs = true; g.sel = null; cx.notify(); }, "Split: before and after side by side", "r"))))
      .child(seg("fv-ws", "pilcrow", null, v.ws, (_e, cx) => setDv(g, { ws: !v.ws }, cx), v.ws ? "Whitespace changes are ignored: click to show them" : "Ignore whitespace changes", "a")))
    .child(seg("fv-wrap", "wrap-text", null, wrap, (_e, cx) => { g.pv().wrap = !wrap; g.sel = null; g.savePv(); cx.notify(); }, wrap ? "Lines wrap: click to scroll sideways instead" : "Wrap long lines", "a"));
}

// ---- blame and history bodies ----------------------------------------------------------------------------------
const note = (t, text) => div().flex_1().p(14).text_size(12).text_color(t.dim).child(text);

export function blameBody(g, t, mono, rowH) {
  const data = g.dvData;
  if (!data || data.state === "loading") return note(t, "Reading the blame…");
  if (data.state === "error") return note(t, data.error);
  const rows = data.rows, A = 176;
  const list = v_virtual_list(`${g.diffId}-blame`, rows.length, rowH, (i) => String(i), (range) => rows.slice(range.start, range.end).map((r) =>
    h_flex().w_full().h(rowH).flex_none().gap(8).when(r.band === 1, (e) => e.bg(t.raised))
      .child(div().w(A).flex_none().pl(8).truncate().text_size(10.5).text_color(t.dim).child(r.first ? (ZERO.test(r.sha) ? "You · not committed yet" : `${r.author.split(" ")[0]} · ${ago(r.time)} · ${short(r.sha)}`) : ""))
      .child(div().w(34).flex_none().text_right().text_color(t.dim).child(String(r.number)))
      .child(div().flex_1().min_w(0).truncate().child(r.text || " ")))).track_scroll(g.diffScroll).size_full();
  return div().flex_1().min_h(0).relative().font_family(mono).text_size(11)
    .child(div().id(`${g.diffId}-x`).size_full().overflow_hidden()
      .on_mouse_down("left", (e, cx) => {
        const x = (e.local_position?.x ?? 0) / g.unit(), y = (e.local_position?.y ?? 0) / g.unit();
        const r = rows[Math.floor((y + (g.diffScroll?.offset?.().y ?? 0)) / rowH)];
        if (r && x < A) openFileAt(g, r.sha, g.diff.path, cx);
      }).child(list))
    .child(Scrollbar.vertical(g.diffId).viewport_from_layout().absolute().inset_0());
}

export function historyBody(g, t, mono) {
  const data = g.dvData;
  if (!data || data.state === "loading") return note(t, "Reading the history…");
  if (data.state === "error") return note(t, data.error);
  if (!data.rows.length) return note(t, "No commits touched this file.");
  return v_flex().id("fv-history-list").flex_1().min_h(0).overflow_y_scrollbar().py(4)
    .children(data.rows.map((c, i) => h_flex().id(`fv-h-${i}`).flex_none().px(12).py(7).gap(10).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
      .when(c.hash === g.selected, (e) => e.bg(t.selected))
      .on_click((_e, cx) => openFileAt(g, c.hash, g.diff.path, cx))
      .child(div().flex_none().font_family(mono).text_size(11).text_color(t.accent).child(short(c.hash)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(c.subject))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(`${c.author.split(" ")[0]} · ${ago(c.time)}`))));
}
