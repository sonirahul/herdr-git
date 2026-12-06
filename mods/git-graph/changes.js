// The uncommitted-changes panel, as GitKraken draws it: Unstaged and Staged lists (Path or Tree), a stage /
// unstage button per file and for all, and below a resizable Commit / Stash / Patch area.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea, InputState, TextareaState } from "gpui-base";
import { exec, notify, openOverlay } from "herdr";
import { perform, openDialog } from "./act.js";
import { icon } from "./menu.js";
import { READ, menuFor, menuHeight, changeLists } from "./git.js";
import { commitAreaHeight } from "./plan.js";

const SUMMARY_MAX = 72;
export { changeLists };

// Shared state of the panel, kept on the graph.
export function initChanges(g, cx) {
  g.cm = { tab: "commit", amend: false, opts: false, signoff: false, noVerify: false, hover: null, stashUntracked: true, open: new Set(), busy: false };
  g.cmSummary = InputState.new({ placeholder: "Commit summary" });
  g.cmSummary.on("change", (_e, cx) => cx.notify());
  g.cmSummary.on("focus", (_e, cx) => cx.notify());
  g.cmSummary.on("blur", (_e, cx) => cx.notify());
  // Enter in the summary commits, when the button would be enabled.
  g.cmSummary.on("submit", (_e, cx) => g.cmCommit?.(cx));
  // One draft per repository: the panel is one view that follows the focused repo, so switching repos swaps the text.
  g.cmDrafts = new Map(); g.cmKey = null;
  const swapDraft = (cx) => {
    if (!g.root) return;
    const key = `${g.on ?? ""}\0${g.root}`;
    if (g.cmKey === key) return;
    const cm = g.cm;
    if (g.cmKey) g.cmDrafts.set(g.cmKey, { summary: g.cmSummary.value(), desc: g.cmDesc.value(), stash: g.cmStash.value(), amend: cm.amend, signoff: cm.signoff, noVerify: cm.noVerify, opts: cm.opts, tab: cm.tab });
    const d = g.cmDrafts.get(key) ?? {};
    g.cmKey = key;
    g.cmSummary.set_value(d.summary ?? ""); g.cmDesc.set_value(d.desc ?? ""); g.cmStash.set_value(d.stash ?? "");
    Object.assign(cm, { amend: d.amend ?? false, signoff: d.signoff ?? false, noVerify: d.noVerify ?? false, opts: d.opts ?? false, tab: d.tab ?? "commit" });
    g.cmSeen = g.cmSummary.value();
    cx.notify();
  };
  // Backstop: if no event woke the panel, the text changing does (it only redraws when the summary differs).
  g.cmSeen = "";
  cx.timer.every(250, (cx) => { swapDraft(cx); const v = g.cmSummary.value(); if (v !== g.cmSeen) { g.cmSeen = v; cx.notify(); } });
  g.cmDesc = TextareaState.new({ placeholder: "Description", rows: 4 });
  g.cmStash = InputState.new({ placeholder: "Stash message (optional)" });
}

const tree = (list) => {
  const root = { name: "", dirs: new Map(), files: [], count: 0 };
  for (const f of list) {
    const parts = f.path.split("/"); let node = root; root.count++;
    for (const d of parts.slice(0, -1)) { if (!node.dirs.has(d)) node.dirs.set(d, { name: d, dirs: new Map(), files: [], count: 0 }); node = node.dirs.get(d); node.count++; }
    node.files.push(f);
  }
  return root;
};

export function changesPane(g, t, mono) {
  const ctx = g.ctx, p = g.pv(), cm = g.cm, { unstaged, staged } = changeLists(g.files);
  const total = new Set([...unstaged, ...staged].map((f) => f.path)).size;
  const desc = p.sortDesc ? -1 : 1, sorted = (l) => [...l].sort((a, b) => a.path.localeCompare(b.path) * desc);
  const view = p.changeView === "tree" ? "tree" : "path";
  const pathsOf = (list, dir) => list.filter((f) => !dir || f.path.startsWith(`${dir}/`)).map((f) => f.path);
  const act = (a, v = {}) => perform(a, v, ctx);
  const menuAt = (target) => { const items = menuFor(target, ctx); openOverlay({ mod: "git-graph", kind: "popup", at: "pointer", width: 300, height: menuHeight(items), props: { role: "menu", target, ctx } }); };
  const statusMark = (s) => (s === "A" ? ["+", t.ansi2] : s === "D" ? ["−", t.ansi1] : s === "U" ? ["!", t.ansi1] : ["●", t.blocked]);
  const pill = (id, text, color, fn) => div().id(id).flex_none().h(24).px(9).flex().items_center().rounded(5).text_size(11.5).font_semibold().cursor_pointer()
    .border_1().border_color(color).bg(color + "26").text_color(color).hover((s) => s.bg(color + "55"))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(fn).child(text);

  const fileRow = (f, section, indent) => {
    const key = `${section}:${f.path}`, isStaged = section === "staged", parts = f.path.split("/"), name = parts.pop(), [mark, mc] = statusMark(f.status);
    const on = g.diff?.path === f.path && g.diff?.section === section, hover = cm.hover === key;
    const target = { kind: "ufile", path: f.path, section, paths: [f.path], untracked: f.untracked ? [f.path] : [] };
    return h_flex().id(`gc-${key}`).h(30).flex_none().pl(indent).pr(8).gap(8).items_center().cursor_pointer().text_size(12.5).when(on, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_hover((h, cx) => { cm.hover = h ? key : (cm.hover === key ? null : cm.hover); cx.notify(); })
      .on_mouse_down("left", (_e, cx) => { g.openDiff(g.commits[0], { path: f.path, untracked: f.untracked, section, status: f.status }, cx); })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); menuAt(target); })
      .child(div().w(12).flex_none().text_size(12).text_color(mc).child(mark))
      .child(h_flex().flex_1().min_w(0).child(div().min_w(0).truncate().text_color(t.dim).child(indent > 12 || !parts.length ? "" : parts.join("/") + "/"))
        .child(div().min_w(0).truncate().text_color(t.foreground).child(name)))
      .when(hover, (e) => e.child(isStaged ? pill(`gc-b-${key}`, "Unstage File", t.ansi1, () => act({ type: "unstage", paths: [f.path] }))
        : pill(`gc-b-${key}`, "Stage File", t.ansi2, () => act({ type: "stage", paths: [f.path] }))));
  };

  const rowsFor = (list, section) => {
    if (view === "path") return sorted(list).map((f) => fileRow(f, section, 12));
    const out = [], root = tree(sorted(list)), all = [];
    const walk = (node, path, depth) => {
      for (const [name, d] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]) * desc)) {
        const dirPath = path ? `${path}/${name}` : name, key = `${section}:${dirPath}`, open = cm.open.has(key); all.push(key);
        const target = { kind: "ufolder", path: dirPath, section, paths: pathsOf(list, dirPath), untracked: list.filter((f) => f.untracked && f.path.startsWith(`${dirPath}/`)).map((f) => f.path) };
        out.push(h_flex().id(`gc-d-${key}`).h(28).flex_none().pl(12 + depth * 14).pr(8).gap(8).items_center().cursor_pointer().text_size(12.5).hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (_e, cx) => { if (open) cm.open.delete(key); else cm.open.add(key); cx.notify(); })
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); menuAt(target); })
          .child(div().w(10).flex_none().text_size(10).text_color(t.dim).child(open ? "▾" : "▸"))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(name))
          .child(div().flex_none().text_color(t.ansi2).child("+")).child(div().flex_none().w(18).text_color(t.muted).child(String(d.count))));
        if (open) walk(d, dirPath, depth + 1);
      }
      for (const f of node.files) out.push(fileRow({ ...f }, section, 12 + depth * 14 + 8));
    };
    walk(root, "", 0);
    const allOpen = all.length > 0 && all.every((k) => cm.open.has(k));
    return [div().id(`gc-exp-${section}`).h(26).flex_none().px(12).flex().items_center().text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => { for (const k of all) { if (allOpen) cm.open.delete(k); else cm.open.add(k); } cx.notify(); })
      .child(allOpen ? "Collapse All" : "Expand All"), ...out];
  };

  const sectionOf = (key, title, list, section, bulk) => v_flex().flex_none()
    .child(h_flex().id(`gc-h-${key}`).h(38).flex_none().px(8).gap(6).items_center().border_b(1).border_color(t.border).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => { p.fold = { ...(p.fold ?? {}), [key]: !p.fold?.[key] }; g.savePv(); cx.notify(); })
      .child(div().w(12).text_size(11).text_color(t.muted).child(p.fold?.[key] ? "▸" : "▾"))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(`${title} (${list.length})`))
      .when(list.length > 0, (e) => e.child(bulk)))
    .when(!p.fold?.[key], (e) => e.children(rowsFor(list, section)))
    .when(!p.fold?.[key] && list.length === 0, (e) => e.child(div().px(12).py(8).text_size(12).text_color(t.dim).child(section === "staged" ? "Nothing staged." : "Working tree clean.")));

  // ---- top bars
  const trash = div().id("gc-trash").w(28).h(26).flex_none().flex().items_center().justify_center().rounded(5).border_1().border_color(t.ansi1).bg(t.ansi1 + "22").text_color(t.ansi1)
    .cursor_pointer().tooltip("Discard all changes").hover((s) => s.bg(t.ansi1 + "55")).on_click(() => { if (total) openDialog({ type: "discardAll" }, ctx); }).child(svg(icon("trash")).size(13));
  const seg = (id, text, on, fn) => h_flex().id(id).h(26).px(14).items_center().gap(6).text_size(12.5).cursor_pointer().border_1().border_color(on ? t.accent : t.border)
    .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).hover((s) => s.text_color(t.foreground)).on_click(fn).child(text);
  const header = h_flex().h(40).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border)
    .child(trash).child(div().flex_1().flex().items_center().justify_center().gap(8).text_size(13).child(`${total} file change${total === 1 ? "" : "s"} on`)
      .child(div().px(8).py(2).rounded(5).bg(t.accent + "33").text_color(t.accent).text_size(12).child(g.current ?? "HEAD")));
  const modeRow = h_flex().h(40).flex_none().px(10).gap(8).items_center()
    .child(div().id("gc-sort").w(28).h(26).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().tooltip(p.sortDesc ? "Z to A" : "A to Z").text_size(11)
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { p.sortDesc = !p.sortDesc; g.savePv(); cx.notify(); }).child(p.sortDesc ? "Z↓A" : "A↓Z"))
    .child(div().flex_1())
    .child(h_flex().child(seg("gc-v-path", "≡  Path", view === "path", (_e, cx) => { p.changeView = "path"; g.savePv(); cx.notify(); }).rounded_l(6))
      .child(seg("gc-v-tree", "⑂  Tree", view === "tree", (_e, cx) => { p.changeView = "tree"; g.savePv(); cx.notify(); }).rounded_r(6)))
    .child(div().flex_1()).child(div().w(28));

  // ---- commit / stash / patch
  const tab = (id, label, glyph) => h_flex().id(`gc-tab-${id}`).h(34).px(12).gap(6).items_center().cursor_pointer().text_size(13).border_b(2).border_color(cm.tab === id ? t.accent : t.background)
    .text_color(cm.tab === id ? t.foreground : t.muted).hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { cm.tab = id; cx.notify(); })
    .child(svg(icon(glyph)).size(14).flex_none()).when(Boolean(label), (e) => e.child(label));
  const check = (id, label, on, fn) => h_flex().id(id).gap(9).items_center().cursor_pointer().text_size(13).on_click(fn)
    .child(div().size(15).flex_none().rounded(4).border_1().border_color(on ? t.accent : t.input).when(on, (e) => e.bg(t.accent)).flex().items_center().justify_center()
      .when(on, (e) => e.child(svg(icon("check")).size(11).text_color(t.accent_foreground)))).child(div().text_color(t.foreground).child(label));
  const summary = g.cmSummary.value(), left = SUMMARY_MAX - summary.length;
  const commitBtn = (label, enabled, fn) => div().id("gc-commit").h(40).w_full().flex_none().flex().items_center().justify_center().gap(8).rounded(6).border_1().text_size(13.5).font_medium()
    .border_color(enabled ? t.ansi2 : t.border).bg(enabled ? t.ansi2 + "55" : t.ansi2 + "18").text_color(enabled ? t.foreground : t.dim)
    .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.ansi2 + "88")).on_click(fn)).child(svg(icon("commit")).size(14).flex_none()).child(label);

  const doCommit = (cx) => {
    if (cm.busy) return;
    if (!g.cmSummary.value().trim()) { notify({ title: "Type a commit message first", level: "warning" }); return; }
    if (!cm.amend && changeLists(g.files).staged.length === 0) { notify({ title: "Nothing is staged", body: "Stage the files you want in this commit first.", level: "warning" }); return; }
    cm.busy = true; cx.notify();
    cx.spawn(async (cx) => {
      const r = await perform({ type: "commitStaged" }, { summary: g.cmSummary.value(), description: g.cmDesc.value(), amend: cm.amend, signoff: cm.signoff, noVerify: cm.noVerify }, ctx);
      cm.busy = false;
      if (r.ok) { g.cmSummary.set_value(""); g.cmDesc.set_value(""); cm.amend = false; }
      cx.notify();
    });
  };
  g.cmCommit = doCommit;
  const setAmend = (on, cx) => {
    cm.amend = on;
    if (on) cx.spawn(async (cx) => {
      const r = await exec("git", [...READ, "log", "-1", "--format=%s%x1f%b"], { cwd: g.root, on: g.on }).catch(() => null);
      if (r?.code === 0) { const [s, b] = r.stdout.replace(/\n$/, "").split("\x1f"); g.cmSummary.set_value(s ?? ""); g.cmDesc.set_value((b ?? "").trim()); }
      cx.notify();
    });
    cx.notify();
  };
  const commitTab = v_flex().gap(10).p(12)
    .child(check("gc-amend", "Amend previous commit", cm.amend, (_e, cx) => setAmend(!cm.amend, cx)))
    .child(v_flex().rounded(7).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().id("gc-summary-box").h(40).px(10).items_center().gap(8).on_mouse_down("left", () => g.cmSummary.focus())
        .child(Input.new(g.cmSummary).flex_1().h(32).text_size(14).text_color(t.foreground))
        .child(div().flex_none().text_size(13).text_color(left < 0 ? t.ansi1 : t.dim).child(String(left))))
      .child(div().h(1).bg(t.border))
      .child(div().id("gc-desc-box").on_mouse_down("left", () => g.cmDesc.focus()).child(Textarea.new(g.cmDesc).h(96).px(10).py(6).text_size(12.5).text_color(t.foreground))))
    .child(h_flex().id("gc-opts").h(26).gap(6).items_center().cursor_pointer().text_size(13).text_color(t.muted).hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { cm.opts = !cm.opts; cx.notify(); }).child(div().w(12).text_size(11).child(cm.opts ? "▾" : "▸")).child("Commit options"))
    .when(cm.opts, (e) => e.child(v_flex().pl(18).gap(8).child(check("gc-signoff", "Sign off (adds a Signed-off-by line)", cm.signoff, (_e, cx) => { cm.signoff = !cm.signoff; cx.notify(); }))
      .child(check("gc-nohooks", "Skip commit hooks (--no-verify)", cm.noVerify, (_e, cx) => { cm.noVerify = !cm.noVerify; cx.notify(); }))))
    .child(commitBtn(cm.busy ? "Working…" : cm.amend ? "Amend previous commit" : !summary.trim() ? "Type a Message to Commit" : staged.length ? `Commit ${staged.length} file${staged.length === 1 ? "" : "s"} to ${g.current ?? "HEAD"}` : "Stage files to commit",
      !cm.busy && Boolean(summary.trim()) && (cm.amend || staged.length > 0), (_e, cx) => doCommit(cx)));
  const stashTab = v_flex().gap(10).p(12)
    .child(div().text_size(12).text_color(t.dim).child("Put every uncommitted change aside. Bring it back from the Stashes list or with Pop."))
    .child(div().id("gc-stash-box").on_mouse_down("left", () => g.cmStash.focus()).child(Input.new(g.cmStash).h(36).px(10).rounded(7).border_1().border_color(t.border).bg(t.background).text_size(13).text_color(t.foreground)))
    .child(check("gc-stash-untracked", "Include untracked files", cm.stashUntracked, (_e, cx) => { cm.stashUntracked = !cm.stashUntracked; cx.notify(); }))
    .child(commitBtn(`Stash ${total} file${total === 1 ? "" : "s"}`, total > 0, (_e, cx) => { act({ type: "stash" }, { message: g.cmStash.value().trim(), untracked: cm.stashUntracked }).then((r) => { if (r.ok) { g.cmStash.set_value(""); cx.notify(); } }); }));
  const copyPatch = (section) => (_e, cx) => cx.spawn(async (cx) => {
    const r = await exec("git", [...READ, "diff", ...(section === "staged" ? ["--cached"] : ["HEAD"])], { cwd: g.root, on: g.on }).catch(() => ({ code: 1, stdout: "" }));
    if (r.code === 0 && r.stdout.trim()) { cx.write_to_clipboard(r.stdout); notify({ title: "Patch copied", body: "Paste it into a file, or `git apply` it.", level: "success", timeout: 3000 }); }
    else notify({ title: "Nothing to put in a patch", body: "New files git doesn't track yet aren't in a patch: stage them first.", level: "warning" });
  });
  const patchTab = v_flex().gap(10).p(12)
    .child(div().text_size(12).text_color(t.dim).child("Copy the changes as a patch you can apply anywhere with `git apply`."))
    .child(commitBtn("Copy patch of staged changes", staged.length > 0, copyPatch("staged")))
    .child(commitBtn("Copy patch of all changes", total > 0, copyPatch("all")));

  const cmH = commitAreaHeight(Math.min(560, p.cmH || 330), g.height); // on a short pane the lists keep at least half the height
  const grip = div().id("gc-grip").h(12).flex_none().flex().items_center().justify_center().cursor_row_resize()
    .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); if (e.click_count >= 2) { p.cmH = 0; g.savePv(); cx.notify(); return; } g.drag = { axis: "c", y: e.position.y, from: cmH }; })
    .child(div().w(120).h(4).rounded(2).bg(t.border));
  return v_flex().size_full().min_h(0)
    .child(header).child(modeRow)
    .child(v_flex().id("gc-lists").flex_1().min_h(0).overflow_y_scrollbar()
      .child(sectionOf("unstaged", "Unstaged Files", unstaged, "unstaged", pill("gc-stage-all", "Stage All Changes", t.ansi2, () => act({ type: "stageAll" }))))
      .child(div().h(16).flex_none())
      .child(sectionOf("staged", "Staged Files", staged, "staged", pill("gc-unstage-all", "Unstage All Changes", t.ansi1, () => act({ type: "unstageAll" })))))
    .child(grip)
    .child(v_flex().flex_none().h(cmH).border_t(1).border_color(t.border)
      .child(h_flex().h(36).flex_none().px(6).border_b(1).border_color(t.border).child(tab("commit", "Commit", "commit")).child(tab("stash", "", "stash")).child(tab("patch", "", "cloud")))
      .child(v_flex().id("gc-body").flex_1().min_h(0).overflow_y_scrollbar().child(cm.tab === "commit" ? commitTab : cm.tab === "stash" ? stashTab : patchTab)));
}
