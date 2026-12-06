import * as S from "../mod/mods/git-graph/selection.js";
import { diffRows } from "../mod/mods/git-graph/git.js";
let n = 0, bad = 0; const ok = (name, c, note = "") => { n++; if (!c) { bad++; console.log("FAIL", name, note); } };
const raw = diffRows("@@ -1,4 +1,4 @@\n keep one\n-old two\n-old three\n+new two\n+new three is a much longer line that will wrap around when the column is narrow\n keep four\n");
const split = []; // same pairing the app does
for (let i = 0; i < raw.length;) { const r = raw[i]; if (r.kind === "-" || r.kind === "+") { const d = [], a = []; while (raw[i]?.kind === "-") d.push(raw[i++]); while (raw[i]?.kind === "+") a.push(raw[i++]); for (let k = 0; k < Math.max(d.length, a.length); k++) split.push({ left: d[k] ?? null, right: a[k] ?? null }); } else { split.push(r.kind === " " ? { left: r, right: r } : { whole: r }); i++; } }
// visual rows
const v = S.visualRows(split, true, 20, true);
ok("wrapping cuts the long line into several rows", v.filter((x) => x.right && x.right.text && x.right.number === 3 || false).length >= 1 && v.length > split.length, v.length);
ok("a continuation row has the other side blank, not missing", v.some((x) => x.left?.filler || x.left === null));
ok("hunk header is a whole row", v[0].whole?.kind === "@");
const u = S.visualRows(raw, false, 20, false); ok("unified, not wrapping: one row per line", u.length === raw.length);
// selection inside one line (partial)
const sel1 = { side: "r", a: { ri: 3, col: 4 }, h: { ri: 3, col: 9 } };
ok("partial selection text", S.selectedText(split, true, sel1) === split[3].right.text.slice(4, 9), S.selectedText(split, true, sel1));
const sel2 = { side: "r", a: { ri: 1, col: 4 }, h: { ri: 3, col: 3 } }; // dragged forward over several rows, the left-only row has no right side
const lines2 = S.selectedLines(split, true, sel2);
ok("selection across lines: first partial, middle full, last partial", lines2.length >= 2 && !lines2[0].full && lines2.at(-1).text.length === 3, JSON.stringify(lines2.map((l) => [l.ri, l.text])));
const backwards = { side: "r", a: sel2.h, h: sel2.a }; ok("dragging backwards selects the same text", S.selectedText(split, true, backwards) === S.selectedText(split, true, sel2));
const left = { side: "l", a: { ri: 2, col: 0 }, h: { ri: 3, col: 99 } }; const ll = S.selectedLines(split, true, left);
ok("Before side: only removed lines, full", ll.length === 2 && ll.every((l) => l.kind === "-" && l.full), JSON.stringify(ll));
ok("a side with a blank row skips it", S.selectedLines(split, true, { side: "r", a: { ri: 1, col: 0 }, h: { ri: 4, col: 5 } }).every((l) => l.text !== undefined));
ok("empty selection is nothing", S.selectedLines(split, true, { side: "l", a: { ri: 1, col: 3 }, h: { ri: 1, col: 3 } }).length === 0);
ok("rangeIn: last row stops at the column", S.rangeIn(split, true, sel2, 3)[1] === 3 && S.rangeIn(split, true, sel2, 1)[0] === 4);
ok("word at column", S.wordAt("const fooBar = 1;", 8).join() === "6,12" && S.wordAt("a  b", 2).join() === "2,3");
// the prompt
const info = { path: "web/app/x.tsx", where: "at commit `5f823a0ca`", side: "After" };
const p = S.composePrompt(info, S.selectedLines(split, true, { side: "r", a: { ri: 2, col: 0 }, h: { ri: 3, col: 999 } }), "  why is this needed?  ");
ok("prompt names file, commit, side, lines", p.startsWith("About `web/app/x.tsx` at commit `5f823a0ca` (After side, lines 2–3):"), p.split("\n")[0]);
ok("prompt has + markers in a diff fence and the question last", p.includes("```diff\n+new two") && p.endsWith("My question: why is this needed?"), p);
const part = S.composePrompt(info, S.selectedLines(split, true, sel1), "what is this?");
ok("a part of one line is quoted plainly", part.includes(", part of the line:") && part.includes("```\n" + split[3].right.text.slice(4, 9) + "\n```"), part);
const many = Array.from({ length: 400 }, (_, i) => ({ kind: "+", number: i + 1, text: "x" + i, full: true }));
const big = S.composePrompt(info, many, "q"); ok("long selections are capped and say so", big.includes("(100 more selected lines were not included)") && big.split("\n").filter((l) => l.startsWith("+x")).length === 300);
console.log(`${n - bad}/${n} passed`);
