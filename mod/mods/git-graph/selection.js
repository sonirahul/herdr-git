// Selecting text in the diff, as plain data (no UI): the diff is laid out in fixed rows of monospace text, so a
// pointer position is a (row, column) and a selection is two of them. Used to highlight, copy, and ask an agent.

export const CHARW = 6.6;        // one character of the 11 px monospace text the diff uses
export const MAX_ASK_LINES = 300; // what an Ask sends at most

// How many characters fit a text column of this width (one spare, so a line never touches the edge).
export const wrapCols = (textWidth) => Math.max(16, Math.floor(textWidth / CHARW) - 1);

// The diff as drawn rows. Long lines are cut into several rows when wrapping, so every row has one height
// and a pointer position maps to exactly one character. unified rows: { kind, number, text }; split rows: { left, right } | { whole }.
export function visualRows(rows, sbs, cols, wrap) {
  const cut = (text) => { if (!wrap || text.length <= cols) return [text]; const a = []; for (let i = 0; i < text.length; i += cols) a.push(text.slice(i, i + cols)); return a; };
  const cell = (c, chunks, k, hl) => (c ? (k < chunks.length ? { kind: c.kind, number: c.number, text: chunks[k], off: k * cols, first: k === 0, hl } : { filler: true, kind: c.kind }) : null);
  const out = [];
  rows.forEach((r, ri) => {
    if (sbs) {
      if (r.whole) { out.push({ ri, whole: r.whole }); return; }
      const L = r.left ? cut(r.left.text) : [], R = r.right ? cut(r.right.text) : [];
      // A removed line beside an added one: the characters that differ are marked inside each.
      const span = r.left && r.right && r.left.kind === "-" && r.right.kind === "+" ? changedSpan(r.left.text, r.right.text) : null;
      for (let k = 0; k < Math.max(L.length, R.length, 1); k++) out.push({ ri, left: cell(r.left, L, k, span?.a), right: cell(r.right, R, k, span?.b) });
    } else if (r.kind === "@") out.push({ ri, whole: r });
    else { const C = cut(r.text); C.forEach((text, k) => out.push({ ri, u: { kind: r.kind, number: r.number, text, off: k * cols, first: k === 0 } })); }
  });
  return out;
}

// The logical line a selection works on: null for a row with nothing on that side or a hunk header.
export const lineAt = (rows, sbs, side, ri) => {
  const r = rows[ri];
  if (!r) return null;
  if (!sbs) return r.kind === "@" ? null : r;
  if (r.whole) return null;
  return side === "r" ? r.right ?? null : r.left ?? null;
};

// Start before end, whichever way it was dragged.
export const ordered = (sel) => {
  const a = sel.a, h = sel.h;
  return a.ri < h.ri || (a.ri === h.ri && a.col <= h.col) ? [a, h] : [h, a];
};
export const isEmpty = (sel) => !sel || (sel.a.ri === sel.h.ri && sel.a.col === sel.h.col);

// The part of row `ri` (logical) that is selected: [from, to) in characters, or null.
export function rangeIn(rows, sbs, sel, ri) {
  if (isEmpty(sel)) return null;
  const line = lineAt(rows, sbs, sel.side, ri);
  if (!line) return null;
  const [s, e] = ordered(sel);
  if (ri < s.ri || ri > e.ri) return null;
  const len = line.text.length;
  const from = ri === s.ri ? Math.min(s.col, len) : 0, to = ri === e.ri ? Math.min(e.col, len) : len;
  return to > from || (len === 0 && ri > s.ri && ri < e.ri) ? [from, to] : to === from && len === 0 && ri !== s.ri && ri !== e.ri ? [0, 0] : null;
}

// What is selected: one entry per line, with whether the whole line is in.
export function selectedLines(rows, sbs, sel) {
  if (isEmpty(sel)) return [];
  const [s, e] = ordered(sel), out = [];
  for (let ri = s.ri; ri <= e.ri; ri++) {
    const line = lineAt(rows, sbs, sel.side, ri);
    if (!line) continue;
    const range = rangeIn(rows, sbs, sel, ri) ?? [0, 0];
    out.push({ ri, kind: line.kind, number: line.number, text: line.text.slice(range[0], range[1]), full: range[0] === 0 && range[1] === line.text.length });
  }
  return out;
}
export const selectedText = (rows, sbs, sel) => selectedLines(rows, sbs, sel).map((l) => l.text).join("\n");

// A word under a column (double click), or the whole line when the column is on a space.
export function wordAt(text, col) {
  const isWord = (ch) => /[\w$]/.test(ch ?? "");
  let a = Math.min(col, text.length), b = a;
  if (!isWord(text[a]) && isWord(text[a - 1])) { a--; b = a; }
  if (!isWord(text[a])) return [a, Math.min(a + 1, text.length)];
  while (a > 0 && isWord(text[a - 1])) a--;
  while (b < text.length && isWord(text[b])) b++;
  return [a, b];
}

// What is typed in Claude Code's input box, read from its screen: the last line that starts with the prompt mark
// (the transcript above also has some). Null when the box is empty or shows only its placeholder ("Try ...").
export function claudeDraft(screen) {
  const lines = String(screen ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^\u276f ?(.*)$/.exec(lines[i]);
    if (!m) continue;
    const text = m[1].trim();
    return text === "" || text.startsWith("Try \"") ? null : text;
  }
  return null;
}

const marker = (kind) => (kind === "+" ? "+" : kind === "-" ? "-" : " ");

// "line 40" / "lines 40–52" from the numbered lines.
export function lineRange(lines) {
  const n = lines.map((l) => l.number).filter((x) => x !== undefined && x !== null);
  if (!n.length) return "";
  const lo = Math.min(...n), hi = Math.max(...n);
  return lo === hi ? `line ${lo}` : `lines ${lo}–${hi}`;
}

// What an agent is told: where the lines are, the lines (with + / - markers), and the question.
// info: { path, where ("at commit `abc`" ...), side ("Before" | "After" | null) }.
export function composePrompt(info, lines, question) {
  const shown = lines.slice(0, MAX_ASK_LINES), more = lines.length - shown.length;
  const place = `${info.side ? `${info.side} side, ` : ""}${lineRange(shown)}`.replace(/, $/, "");
  const partial = shown.some((l) => !l.full);
  let code;
  if (shown.length === 1 && partial) code = `\`\`\`\n${shown[0].text}\n\`\`\``;
  else code = `\`\`\`diff\n${shown.map((l) => `${marker(l.kind)}${partial && !l.full ? l.text : l.text}`).join("\n")}\n\`\`\``;
  const head = `About \`${info.path}\` ${info.where}${place ? ` (${place})` : ""}${shown.length === 1 && partial ? ", part of the line" : ""}:`;
  const hint = info.hint ? `(${info.hint})` : null;
  return [head, code, more > 0 ? `(${more} more selected lines were not included)` : null, hint, `My question: ${question.trim()}`].filter(Boolean).join("\n");
}

// ---- The file viewer (blame, history, hunks, characters that changed) ---------------------------------------

// `git blame --line-porcelain`: a header line "<sha> <orig> <final> [<count>]", then "key value" lines, then "\t<text>".
export function parseBlame(text) {
  const out = [];
  let cur = null;
  for (const line of String(text ?? "").split("\n")) {
    if (line.startsWith("\t")) { if (cur) { out.push({ ...cur, text: line.slice(1) }); cur = null; } continue; }
    const head = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+)/.exec(line);
    if (head) { cur = { sha: head[1], number: Number(head[2]), author: "", time: 0, summary: "" }; continue; }
    if (!cur) continue;
    if (line.startsWith("author ")) cur.author = line.slice(7);
    else if (line.startsWith("author-time ")) cur.time = Number(line.slice(12)) || 0;
    else if (line.startsWith("summary ")) cur.summary = line.slice(8);
  }
  return out;
}

// `git log --follow --format=%H%x1f%an%x1f%at%x1f%s`: the commits that touched a file.
export function parseHistory(text) {
  return String(text ?? "").split("\n").filter(Boolean).map((l) => { const [hash, author, time, subject] = l.split("\x1f"); return { hash, author, time: Number(time) || 0, subject: subject ?? "" }; })
    .filter((c) => /^[0-9a-f]{40,64}$/.test(c.hash));
}

// The characters that differ between two versions of a line: what is left after the shared start and end.
// Returns [from, to) in `a` and in `b`, or null when they are the same or nothing is shared worth showing.
export function changedSpan(a, b) {
  if (a === b) return null;
  let s = 0;
  const max = Math.min(a.length, b.length);
  while (s < max && a[s] === b[s]) s++;
  let e = 0;
  while (e < max - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  // Whole words, not loose letters: widen the changed part to the edges of the words it touches.
  const word = (ch) => /[\w$]/.test(ch ?? "");
  while (s > 0 && word(a[s - 1]) && word(b[s - 1])) s--;
  while (e > 0 && word(a[a.length - e]) && word(b[b.length - e])) e--;
  // A line with almost nothing in common is simply all different: highlighting all of it adds nothing.
  if (s + e < Math.min(a.length, b.length) * 0.3) return null;
  return { a: [s, a.length - e], b: [s, b.length - e] };
}

// Where each block of changes starts, as an index into the drawn rows (for the up / down arrows).
export function hunkStarts(vrows) {
  const changed = (v) => Boolean(v.u ? v.u.kind === "+" || v.u.kind === "-" : (v.left && !v.left.filler && v.left.kind === "-") || (v.right && !v.right.filler && v.right.kind === "+"));
  const out = [];
  vrows.forEach((v, i) => { if (!v.whole && changed(v) && !(i > 0 && !vrows[i - 1].whole && changed(vrows[i - 1]))) out.push(i); });
  return out;
}
// The next / previous start from the row at the top of the view.
export const nextHunk = (starts, top) => starts.find((i) => i > top) ?? null;
export const prevHunk = (starts, top) => [...starts].reverse().find((i) => i < top) ?? null;

// The changed blocks of the drawn rows as ranges, plus the overview strip's marks: for each block, whether it removes
// and / or adds. `ranges` is what the up / down arrows walk through.
export function changeMap(vrows) {
  const kinds = (v) => (v.whole ? 0 : v.u ? (v.u.kind === "+" ? 2 : v.u.kind === "-" ? 1 : 0)
    : ((v.left && !v.left.filler && v.left.kind === "-" ? 1 : 0) | (v.right && !v.right.filler && v.right.kind === "+" ? 2 : 0)));
  const ranges = [];
  let cur = null;
  vrows.forEach((v, i) => {
    const k = kinds(v);
    if (!k) { cur = null; return; }
    if (!cur) { cur = { start: i, end: i, del: false, add: false }; ranges.push(cur); }
    cur.end = i; if (k & 1) cur.del = true; if (k & 2) cur.add = true;
  });
  return { N: vrows.length, ranges };
}

// The arrows: which block is "current". From the block before / after the current one if it is still on screen,
// else from what is at the top of the view.
export function stepChange(ranges, current, top, visible, dir) {
  if (!ranges.length) return null;
  const onScreen = current !== null && current !== undefined && ranges[current] && ranges[current].start >= top - 1 && ranges[current].start <= top + visible;
  let i;
  if (onScreen) i = current + dir;
  else i = dir > 0 ? ranges.findIndex((r) => r.start > top) : (() => { for (let k = ranges.length - 1; k >= 0; k--) if (ranges[k].start < top) return k; return -1; })();
  if (i < 0 || i >= ranges.length) return { index: Math.max(0, Math.min(ranges.length - 1, onScreen ? current : dir > 0 ? ranges.length - 1 : 0)), edge: true };
  return { index: i, edge: false };
}
