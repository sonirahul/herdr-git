// The four columns: side (refs), list (the graph), diff (before / after) and files (details / changes).
// Nothing is hidden for you: the first load shows side + list; a selected commit adds diff + files and you fold the
// left two yourself (the app does it once, when a commit is first picked). A folded column is a thin strip with an
// arrow. Whatever you open fits: a window too small for the minimums squeezes the columns instead of refusing.
export const COL = {
  side:  { min: 170, floor: 110, pref: () => 210 },
  list:  { min: 220, floor: 150, pref: (inner) => Math.round(inner * 0.34) },
  diff:  { min: 300, floor: 200 },
  files: { min: 300, floor: 220, pref: () => 340 },
};
export const STRIP = 14; // the thin strip beside side / list / files: fold arrow, and the drag handle when open

// state: { W, hasSelection, diffOpen (false once the person closed before/after), fold: { side, list, files }, pref: { side, list, files } }
export function planColumns(state) {
  const W = Math.floor(state.W ?? 0), fold = state.fold ?? {}, pref = state.pref ?? {}, sel = Boolean(state.hasSelection);
  const present = { side: true, list: true, diff: sel && state.diffOpen !== false, files: sel };
  const strips = ["side", "list", "files"].filter((p) => present[p]).length * STRIP;
  const avail = Math.max(0, W - strips);
  const vis = ["side", "list", "diff", "files"].filter((p) => present[p] && !fold[p]);
  const w = {};
  if (vis.length === 1) w[vis[0]] = avail;
  else if (vis.length > 1) {
    const sum = (key) => vis.reduce((n, p) => n + COL[p][key], 0), sumMin = sum("min"), sumFloor = sum("floor");
    if (avail >= sumMin) {
      let extra = avail - sumMin;
      for (const p of vis) w[p] = COL[p].min;
      const flex = vis.includes("diff") ? "diff" : vis.includes("list") ? "list" : vis.at(-1);
      for (const p of vis) {
        if (p === flex || extra <= 0) continue;
        const add = Math.min(extra, Math.max(0, Math.round(pref[p] || COL[p].pref(avail)) - COL[p].min));
        w[p] += add; extra -= add;
      }
      w[flex] += extra;
    } else {
      // Not enough room for the minimums: shrink every open column together, down to its floor and then below.
      const t = avail >= sumFloor ? (avail - sumFloor) / (sumMin - sumFloor) : 0, scale = avail >= sumFloor ? 1 : avail / sumFloor;
      for (const p of vis) w[p] = Math.floor((COL[p].floor + (COL[p].min - COL[p].floor) * t) * scale);
      w[vis.at(-1)] += avail - vis.reduce((n, p) => n + w[p], 0); // the rounding remainder
    }
  }
  return { present, show: Object.fromEntries(["side", "list", "diff", "files"].map((p) => [p, vis.includes(p)])), w, strips, count: vis.length };
}

// How tall the commit's details block may be (the files list keeps the rest), and the commit area of the changes panel.
export const detailsMaxHeight = (paneHeight) => Math.round(Math.max(170, (paneHeight || 700) * 0.5));
export const commitAreaHeight = (pref, paneHeight) => Math.round(Math.min(Math.max(190, pref || 330), Math.max(190, (paneHeight || 700) * 0.5)));

