// Lays commits out on lanes. Commits come newest first, every child before its
// parents (git log --date-order). A lane is a column waiting for one commit and
// keeps its column until that commit arrives, so lines bend only where
// branches fork or merge. A commit marked `dashed` (uncommitted changes) draws
// its line to its parent dashed.
//
// Each row gets the commit's lane and its segments [fromLane, fromY, toLane,
// toY, colorLane, dashed], with y 0 = top of the row, 0.5 = the dot, 1 = bottom.
//
// pins: tip hashes that get the leftmost columns, in order ("Pin to Left"). A pinned column is held free from
// the top of the graph and only draws once its commit arrives.
export function layoutLanes(commits, pins = []) {
  const lanes = [], dashed = []; // lanes[i]: the hash that column waits for, or null
  const held = new Set();         // columns reserved for a pinned tip that hasn't come yet
  [...new Set(pins)].forEach((h, i) => { lanes[i] = h; dashed[i] = false; held.add(i); });
  const free = () => { const i = lanes.indexOf(null); return i < 0 ? lanes.length : i; };
  let width = 1;
  const rows = commits.map((commit) => {
    const before = lanes.slice(), wasDashed = dashed.slice(), segments = [];
    const wasHeld = new Set(held);
    let lane = before.indexOf(commit.hash);
    held.delete(lane);
    if (lane < 0) { lane = free(); lanes[lane] = commit.hash; dashed[lane] = false; } // a branch tip: nothing above it
    before.forEach((hash, j) => {
      if (hash === null || hash === undefined) return;
      if (wasHeld.has(j)) { if (hash === commit.hash) held.delete(j); return; } // nothing to draw above a pinned tip
      if (hash === commit.hash) {
        segments.push([j, 0, lane, 0.5, j, Boolean(wasDashed[j])]);
        if (j !== lane) { lanes[j] = null; dashed[j] = false; } // branches that end here
      } else segments.push([j, 0, j, 1, j, Boolean(wasDashed[j])]);
    });
    const [first, ...rest] = commit.parents;
    lanes[lane] = first ?? null;
    dashed[lane] = Boolean(first && commit.dashed);
    if (first) segments.push([lane, 0.5, lane, 1, lane, dashed[lane]]);
    for (const parent of rest) {
      let k = lanes.indexOf(parent);
      if (k < 0) { k = free(); lanes[k] = parent; dashed[k] = Boolean(commit.dashed); }
      segments.push([lane, 0.5, k, 1, k, dashed[k]]);
    }
    width = Math.max(width, before.length, lanes.length);
    while (lanes.length && lanes[lanes.length - 1] === null) { lanes.pop(); dashed.length = lanes.length; }
    return { lane, segments };
  });
  return { rows, width };
}
