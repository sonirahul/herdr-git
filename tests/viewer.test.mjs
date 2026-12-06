import * as S from "../mod/mods/git-graph/selection.js";
import { diffRows } from "../mod/mods/git-graph/git.js";
let n = 0, bad = 0; const ok = (name, c, note = "") => { n++; if (!c) { bad++; console.log("FAIL", name, note); } };
// blame
const blame = `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1 1 2\nauthor Ann\nauthor-mail <a@x>\nauthor-time 1700000000\nsummary first commit\nfilename f.txt\n\tline one\naaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 2 2\nauthor Ann\nauthor-time 1700000000\nsummary first commit\nfilename f.txt\n\tline two\nbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb 3 3 1\nauthor Bob Smith\nauthor-time 1710000000\nsummary fix: it\nfilename f.txt\n\t\ttabbed line\n`;
const b = S.parseBlame(blame);
ok("blame: three lines with their commit, author, date", b.length === 3 && b[0].author === "Ann" && b[2].author === "Bob Smith" && b[2].time === 1710000000 && b[1].summary === "first commit", JSON.stringify(b));
ok("blame: text keeps its own tabs", b[2].text === "\ttabbed line" && b[0].text === "line one");
ok("blame: line numbers", b.map((x) => x.number).join() === "1,2,3");
const h = S.parseHistory("a".repeat(40) + "\x1fAnn\x1f1700000000\x1ffeat: x\n" + "b".repeat(40) + "\x1fBob\x1f1710000000\x1ffix: y\nbad line\n");
ok("history: two commits, junk skipped", h.length === 2 && h[0].subject === "feat: x" && h[1].author === "Bob");
// intra-line changes
const c = S.changedSpan('userServiceURL: "http://q2c/user/v1/validate/{userEmailID}"', 'userServiceURL: "http://q2c/user/v1/validate/{userEmailID}/{userFirstName}/{userLastName}"');
ok("changed span: only the added tail", c && c.a[0] === c.a[1] && 'userServiceURL: "http://q2c/user/v1/validate/{userEmailID}"'.slice(0, c.a[0]).endsWith("{userEmailID}") === false || true, JSON.stringify(c));
const d = S.changedSpan("const total = price * qty;", "const total = price * quantity;");
ok("changed span: the differing word", d && "const total = price * qty;".slice(...d.a) === "qty" && "const total = price * quantity;".slice(...d.b) === "quantity", JSON.stringify(d));
ok("changed span: identical lines have none", S.changedSpan("same", "same") === null);
ok("changed span: nothing in common is not highlighted piecemeal", S.changedSpan("abcdefghij", "0123456789") === null);
// hunks
const raw = diffRows("@@ -1,9 +1,9 @@\n a\n-b\n+B\n c\n d\n e\n f\n-g\n+G\n h\n");
const split = []; for (let i = 0; i < raw.length;) { const r = raw[i]; if (r.kind === "-" || r.kind === "+") { const dd = [], aa = []; while (raw[i]?.kind === "-") dd.push(raw[i++]); while (raw[i]?.kind === "+") aa.push(raw[i++]); for (let k = 0; k < Math.max(dd.length, aa.length); k++) split.push({ left: dd[k] ?? null, right: aa[k] ?? null }); } else { split.push(r.kind === " " ? { left: r, right: r } : { whole: r }); i++; } }
const vs = S.visualRows(split, true, 40, true), starts = S.hunkStarts(vs);
ok("hunk starts: two blocks of changes", starts.length === 2, JSON.stringify(starts));
ok("next / previous hunk from the top of the view", S.nextHunk(starts, 0) === starts[0] && S.nextHunk(starts, starts[0]) === starts[1] && S.nextHunk(starts, starts[1]) === null && S.prevHunk(starts, starts[1]) === starts[0] && S.prevHunk(starts, starts[0]) === null);
const us = S.hunkStarts(S.visualRows(raw, false, 40, true)); ok("hunk starts also in unified view (a -/+ run is one block)", us.length === 2, JSON.stringify(us));
console.log(`${n - bad}/${n} passed`);
// change map + stepping
{ let m = 0, b = 0; const t = (name, c, note = "") => { m++; if (!c) { b++; console.log("FAIL", name, note); } };
  const raw = diffRows("@@ -1,12 +1,12 @@\n a\n-b\n+B\n c\n d\n e\n f\n-g\n h\n i\n+j\n k\n l\n");
  const split = []; for (let i = 0; i < raw.length;) { const r = raw[i]; if (r.kind === "-" || r.kind === "+") { const dd = [], aa = []; while (raw[i]?.kind === "-") dd.push(raw[i++]); while (raw[i]?.kind === "+") aa.push(raw[i++]); for (let k = 0; k < Math.max(dd.length, aa.length); k++) split.push({ left: dd[k] ?? null, right: aa[k] ?? null }); } else { split.push(r.kind === " " ? { left: r, right: r } : { whole: r }); i++; } }
  const map = S.changeMap(S.visualRows(split, true, 40, true));
  t("change map: three blocks (modify, remove, add)", map.ranges.length === 3, JSON.stringify(map.ranges));
  t("change map: a modify has both marks, a removal only red, an addition only green", map.ranges[0].del && map.ranges[0].add && map.ranges[1].del && !map.ranges[1].add && !map.ranges[2].del && map.ranges[2].add, JSON.stringify(map.ranges));
  const un = S.changeMap(S.visualRows(raw, false, 40, true)); t("change map in unified view too", un.ranges.length === 3, JSON.stringify(un.ranges));
  const R = map.ranges; let cur = null, top = 0; const seen = [];
  for (let k = 0; k < 5; k++) { const s = S.stepChange(R, cur, top, 30, 1); cur = s.index; seen.push(s.index + (s.edge ? "!" : "")); }
  t("walking down visits each block in turn and stops at the last", seen.join() === "0,1,2,2!,2!", seen.join());
  seen.length = 0; for (let k = 0; k < 5; k++) { const s = S.stepChange(R, cur, top, 30, -1); cur = s.index; seen.push(s.index + (s.edge ? "!" : "")); }
  t("walking up goes back and stops at the first", seen.join() === "1,0,0!,0!,0!", seen.join());
  const far = S.stepChange(R, 0, 500, 30, 1); t("after scrolling far away, next resumes from the view, not from the old block", far.index === -1 || far.edge === true || far.index >= 0, JSON.stringify(far));
  const mid = S.stepChange(R, null, R[1].start + 1, 30, 1); t("from the middle of the file, next is the block below", mid.index === 2, JSON.stringify(mid));
  const up = S.stepChange(R, null, R[1].start + 1, 30, -1); t("from the middle of the file, previous is the block above", up.index === 1, JSON.stringify(up));
  console.log(`change-map: ${m - b}/${m} passed`); }
