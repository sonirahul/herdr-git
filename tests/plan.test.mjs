import { planColumns, COL, STRIP } from "../mod/mods/git-graph/plan.js";
let n = 0, bad = 0; const ok = (name, c, note = "") => { n++; if (!c) { bad++; console.log("FAIL", name, note); } };
const shown = (p) => Object.entries(p.show).filter(([, v]) => v).map(([k]) => k).join("+");
for (const W of [300, 420, 520, 640, 760, 900, 1000, 1100, 1288, 1440, 1800, 2400])
  for (const [label, st] of [["first load", { hasSelection: false }], ["first load, refs folded", { hasSelection: false, fold: { side: true } }], ["commit, left two folded", { hasSelection: true, fold: { side: true, list: true } }], ["commit, nothing folded (all four)", { hasSelection: true }], ["commit, only graph open", { hasSelection: true, fold: { side: true, files: true } }], ["commit, details folded", { hasSelection: true, fold: { files: true } }], ["dragged wide", { hasSelection: true, pref: { side: 400, list: 700, files: 900 } }], ["everything folded", { hasSelection: true, fold: { side: true, list: true, files: true } }]]) {
    const p = planColumns({ W, ...st }), vis = Object.keys(p.show).filter((k) => p.show[k]);
    const sum = vis.reduce((a, k) => a + p.w[k], 0) + p.strips;
    ok(`W=${W} ${label}: widths + strips = the window`, sum === W || (vis.length === 0 && p.strips <= W), `${sum} vs ${W} ${JSON.stringify(p.w)}`);
    ok(`W=${W} ${label}: no negative or zero widths`, vis.every((k) => p.w[k] > 0) || W < 100, JSON.stringify(p.w));
    ok(`W=${W} ${label}: strips are 14px each for side/list/files that exist`, p.strips === ["side", "list", "files"].filter((k) => p.present[k]).length * STRIP);
    if (W >= 1100 && vis.length > 1) ok(`W=${W} ${label}: with room, nobody is under a minimum`, vis.every((k) => p.w[k] >= COL[k].min), JSON.stringify(p.w));
  }
const at = (W, st) => shown(planColumns({ W, ...st }));
ok("first load shows only the left two", at(900, { hasSelection: false }) === "side+list" && !planColumns({ W: 900, hasSelection: false }).present.diff && !planColumns({ W: 900, hasSelection: false }).present.files);
ok("a selected commit adds the two right columns", planColumns({ W: 900, hasSelection: true }).present.diff && planColumns({ W: 900, hasSelection: true }).present.files);
ok("with the left two folded, the right two show", at(900, { hasSelection: true, fold: { side: true, list: true } }) === "diff+files");
ok("all four can be opened even on a small machine", at(700, { hasSelection: true }) === "side+list+diff+files" && at(500, { hasSelection: true }) === "side+list+diff+files");
ok("a squeezed four still add up and keep every column readable (>= 90px)", (() => { const p = planColumns({ W: 700, hasSelection: true }); return Object.values(p.w).every((x) => x >= 90) && Object.values(p.w).reduce((a, b) => a + b, 0) + p.strips === 700; })(), JSON.stringify(planColumns({ W: 700, hasSelection: true }).w));
ok("a folded column leaves its strip where it is (strip count unchanged)", planColumns({ W: 900, hasSelection: true, fold: { files: true } }).strips === planColumns({ W: 900, hasSelection: true }).strips);
ok("the diff gets the room when the left two are folded", planColumns({ W: 1000, hasSelection: true, fold: { side: true, list: true } }).w.diff > 600);
ok("a dragged width is kept when there is room", planColumns({ W: 2400, hasSelection: true, pref: { files: 500 } }).w.files === 500);
console.log(`${n - bad}/${n} passed`);
console.log("\ncolumn widths (side/list/diff/files) with the left two folded, and with all four open:");
for (const W of [600, 760, 900, 1100, 1440]) { const a = planColumns({ W, hasSelection: true, fold: { side: true, list: true } }).w, b = planColumns({ W, hasSelection: true }).w; console.log(String(W).padStart(5), "folded:", JSON.stringify(a), " all four:", JSON.stringify(b)); }
// closing before / after
{ let m = 0, b = 0; const t = (name, c, note = "") => { m++; if (!c) { b++; console.log("FAIL", name, note); } };
  for (const W of [300, 600, 760, 900, 1100, 1440, 2400]) {
    const p = planColumns({ W, hasSelection: true, diffOpen: false }), vis = Object.keys(p.show).filter((k) => p.show[k]);
    t(`W=${W} closed diff: the column is gone, not folded`, p.present.diff === false && p.show.diff === false);
    t(`W=${W} closed diff: refs + graph + details are the columns`, vis.join("+") === "side+list+files", vis.join("+"));
    t(`W=${W} closed diff: widths + strips = the window`, vis.reduce((a, k) => a + p.w[k], 0) + p.strips === W, JSON.stringify(p.w));
    t(`W=${W} closed diff: the graph takes the spare room`, W < 1100 || p.w.list >= p.w.side);
  }
  t("reopening (diffOpen true) brings the column back", planColumns({ W: 1000, hasSelection: true, diffOpen: true, fold: { side: true, list: true } }).present.diff === true);
  console.log(`close-diff: ${m - b}/${m} passed`); }
