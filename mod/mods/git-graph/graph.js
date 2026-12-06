// The graph itself: Git Graph's table (graph, description, date, author,
// commit) for the focused pane's repository, or `props.folder` when opened as
// a pane. Labels take double-clicks (checkout) and right-clicks (menus).
import { div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { spaces, panes, focused, layout, run, exec, watchFolder, readTextFile, theme, settings, props, shared, setShared, openOverlay, home, notify, knownAgents, updates } from "herdr";
import { layoutLanes } from "./lanes.js";
import { READ, STATUS, UNCOMMITTED, LABEL, logArgs, parseLog, parseStatus, withUncommitted, STASH_LIST, parseStash, withStashes, LOCAL_REFS, OTHER_REFS, WORKTREES, parseLocal, parseOtherRefs, parseWorktrees, labelsOf, hitLabel,
  menuFor, menuHeight, rewriteInfo, fileArgs, joinFiles, diffArgs, diffRows } from "./git.js";
import { perform, openDialog, showChanges } from "./act.js";
import { icon } from "./menu.js";
import { available, check, openUpdate, newer } from "./update.js";
import { changesPane, changeLists, initChanges } from "./changes.js";
import { diffBody, selectionText, STRIP_PAD } from "./diffview.js";
import { initViewer, loadView, viewerHeader, viewerToolbar, blameBody, historyBody } from "./fileviewer.js";
import { isEmpty } from "./selection.js";
import { planColumns } from "./plan.js";
import { depthOf, unsearched, findArgs, parseFound, REPO_STATUS, LATEST_TAG, FETCH, REMOTES, fetchable, parseRepoStatus, parseRemotes, webUrl, syncOf } from "./repos.js";

// The frame the shown tab's panes are drawn in, so the panel beside them takes the
// same corner radius; Herdr's own pane mod walks the same one (mods/pane/main.js).
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab) return node.content.pane ?? null;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter((child) => !child.hidden);
    children = [visible.find((child) => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) { const frame = paneFrame(child); if (frame) return frame; }
  return null;
}

function location(folder) {
  if (folder) return { cwd: folder, on: null };
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}

// Pairs a unified diff's rows into left (old) / right (new) rows: a run of removals sits
// beside the run of additions that follows it, context shows on both sides.
function splitRows(rows) {
  const out = [];
  for (let i = 0; i < rows.length;) {
    const r = rows[i];
    if (r.kind === "-" || r.kind === "+") {
      const dels = [], adds = [];
      while (rows[i]?.kind === "-") dels.push(rows[i++]);
      while (rows[i]?.kind === "+") adds.push(rows[i++]);
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    } else { out.push(r.kind === " " ? { left: r, right: r } : { whole: r }); i++; }
  }
  return out;
}

const PAGE = 300, ROW = 24, LANE = 12, PAD = 6, DIFF_ROW = 20;
// Herdr 0.1.12 zooms a list itself ("Lists in mods follow the zoom"): its row
// heights and the lines painted in its rows are layout units there, where before
// they were screen pixels. Asked once: the version doesn't change while running.
let zoomedLists;
const listsZoom = () => zoomedLists ??= (() => { try { const v = updates()?.app?.version; return Boolean(v) && !newer("0.1.12", v); } catch { return false; } })();
// The graph column's default keeps room for its "Graph" heading (and a lane or two) in narrow repos.
const GRAPH_MIN = 56;
// The commit details strip: a height the person dragged to, or (before any drag) the room the
// commit list leaves, so a short history doesn't leave the strip a fixed 320 with a gap above it.
// It always leaves the list room for DETAIL_ROWS commits.
const DETAIL_DEFAULT = 320, DETAIL_MIN = 120, DETAIL_ROWS = 3;
// Above the list and the strip: the header (42), the toolbar (34) and the column headings (24), plus the border.
const CHROME_H = 136;
// side: which way a drag widens it. Graph's handle is on its right edge, the others' on their left.
const COLUMNS = { graph: { width: null, min: 24, side: 1 }, date: { width: 62, min: 36, max: 240, side: -1 },
  author: { width: 120, min: 50, max: 400, side: -1 }, hash: { width: 66, min: 40, max: 200, side: -1 } };
const withDefaults = (saved) => ({ ...Object.fromEntries(Object.entries(COLUMNS).map(([k, c]) => [k, c.width])), ...saved });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad2 = (n) => String(n).padStart(2, "0");
const laneColors = (t) => [t.ansi4, t.ansi2, t.ansi5, t.ansi3, t.ansi6, t.ansi1, t.ansi12, t.ansi10, t.ansi13, t.ansi11, t.ansi14, t.ansi9];
const isRefChange = (p) => /\/(HEAD|packed-refs)$|\/refs\//.test(p);
const inGitDir = (p) => p.includes("/.git/") || p.endsWith("/.git");

export function ago(seconds) {
  const s = Date.now() / 1000 - seconds;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d`;
  const d = new Date(seconds * 1000);
  return d.getFullYear() === new Date().getFullYear() ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function stamp(seconds) {
  const d = new Date(seconds * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const tilde = (path, on) => (!on && path?.startsWith(home()) ? "~" + path.slice(home().length) : path);
const brief = (c) => ({ hash: c.hash, subject: c.subject, parents: c.parents, ...(c.stash ? { stash: true, ref: c.ref } : {}) });
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// x / y: the index and working-tree letters, so staging a file (same name, same status) still counts as a change.
const sameFiles = (a, b) => a.length === b.length && a.every((f, i) => f.path === b[i].path && f.status === b[i].status && f.x === b[i].x && f.y === b[i].y);
// The graph's view of refs, one setting every graph reads: remotes / branches hidden, one soloed, branches pinned left.
const REMOTE_VIEW = { hide: [], solo: null, hideRefs: [], soloRef: null, pins: [] };
const setView = (rv) => { REMOTE_VIEW.hide = rv.hide ?? []; REMOTE_VIEW.solo = rv.solo ?? null; REMOTE_VIEW.hideRefs = rv.hideRefs ?? []; REMOTE_VIEW.soloRef = rv.soloRef ?? null; REMOTE_VIEW.pins = rv.pins ?? []; };
const scopeOf = ({ all, remotes }) => `${all} ${remotes} ${JSON.stringify(REMOTE_VIEW)}`;
// Folders kept as they were last read, and commits' details (a commit never changes).
const SEEN = 24, DETAILS = 200;
const keep = (map, key, value, max) => { map.delete(key); map.set(key, value); if (map.size > max) map.delete(map.keys().next().value); };

// What belongs to one folder: a new folder starts from this, and leaving one keeps it.
// workspace: the repositories under a folder that isn't one (Manygit), their
// statuses, and the one opened from that list (its graph shows until Back).
const folderState = () => ({
  state: "loading", root: null, on: null, cwd: null, error: null,
  workspace: null, statuses: new Map(), opened: null, skipped: false,
  base: [], commits: [], rows: [], lanes: 1, labels: new Map(), index: new Map(), hasMore: false, limit: PAGE, files: [], ctx: null,
  head: null, current: null, branches: [], remoteNames: [], stashes: [], localBranches: [], remoteBranches: [], tags: [], worktrees: [], remoteUrls: [], signature: null, scope: null, moreAsked: null,
  selected: null, details: null, diff: null,
});

// Everything the table shows for a folder, in one round of git calls: each
// answers from any subfolder, and status names paths from the repository root.
// status: false leaves the working tree unread. `git status` runs the clean
// filters a repository's own config defines, so a folder is only read ahead
// (warm) for its history and refs; its uncommitted row comes when it's shown.
async function readFolder(cwd, on, { all, remotes, limit, status: withStatus = true }) {
  const git = (args) => exec("git", [...READ, ...args], { cwd, on });
  const [top, log, head, current, branches, remoteNames, status, stash, loc, other, wt, urls] = await Promise.all([
    // One commit past the page says whether there are more, as Git Graph asks.
    exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }), git(logArgs({ all, remotes, limit: limit + 1, ...REMOTE_VIEW })),
    git(["rev-parse", "--verify", "-q", "HEAD"]), git(["symbolic-ref", "-q", "--short", "HEAD"]),
    git(["for-each-ref", "--format=%(refname)", "refs/heads"]), git(["remote"]), withStatus ? git(STATUS) : null, git(STASH_LIST), git(LOCAL_REFS), git(OTHER_REFS), git(WORKTREES), exec("git", REMOTES, { cwd, on })]);
  if (top.code !== 0) return { state: "norepo", cwd, on };
  // A log that fails without a HEAD is a repository with no commits yet.
  if (log.code !== 0 && head.code === 0) throw new Error(log.stderr.trim());
  const base = log.code === 0 ? parseLog(log.stdout) : [];
  return {
    root: top.stdout.trim(), on, cwd, base: base.slice(0, limit), limit, hasMore: base.length > limit,
    head: head.code === 0 ? head.stdout.trim() : null, current: current.code === 0 ? current.stdout.trim() : null,
    branches: branches.stdout.split("\n").filter(Boolean).map((r) => r.replace(/^refs\/heads\//, "")),
    remoteNames: remoteNames.stdout.split("\n").filter(Boolean),
    files: status?.code === 0 ? parseStatus(status.stdout) : [],
    stashes: stash.code === 0 ? parseStash(stash.stdout) : [],
    localBranches: loc.code === 0 ? parseLocal(loc.stdout) : [], ...(other.code === 0 ? (({ remotes, tags }) => ({ remoteBranches: remotes, tags }))(parseOtherRefs(other.stdout)) : { remoteBranches: [], tags: [] }),
    worktrees: wt.code === 0 ? parseWorktrees(wt.stdout) : [],
    remoteUrls: urls.code === 0 ? parseRemotes(urls.stdout) : [],
    signature: [loc.stdout, other.stdout, wt.stdout, stash.stdout, log.stdout, head.stdout, current.stdout, branches.stdout, remoteNames.stdout].join("\0"), scope: scopeOf({ all, remotes }),
  };
}

// A row's status: one git call (with the newest tag beside it when tags show),
// and `git remote` only when the branch has no upstream.
async function readRepo(path, on, tags) {
  const [r, tag] = await Promise.all([exec("git", REPO_STATUS, { cwd: path, on }), tags ? exec("git", LATEST_TAG, { cwd: path, on }) : null]);
  if (r.code !== 0) return { error: (r.stderr || "git status failed").trim().split("\n").pop() };
  const st = parseRepoStatus(r.stdout);
  if (tag?.code === 0 && tag.stdout.trim()) st.tag = tag.stdout.trim();
  if (!st.upstream) st.hasRemote = Boolean((await exec("git", [...READ, "remote"], { cwd: path, on })).stdout.trim());
  return st;
}

// Runs fn over items, at most `limit` at a time (manygit's 8).
async function pool(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}
const depthSetting = () => depthOf(shared("git-graph.depth"));
const tagsShown = () => shared("git-graph.tags") === true;


export class Graph {
  init(cx) {
    { const rv = shared("git-graph.remoteView") ?? {}; setView(rv); this.seenRV = JSON.stringify(rv); }
    this.filter = InputState.new({ value: "" });
    this.filter.on("change", (_e, cx) => { this.filterText = this.filter.value().trim().toLowerCase(); cx.notify(); });
    this.folder = props()?.folder ?? null;
    // A scrollbar finds its list by name: each copy (panel, pane) needs its own.
    this.listId = `graph-rows-${Math.random().toString(36).slice(2)}`;
    this.diffId = `${this.listId}-diff`;
    this.listScroll = VirtualListScrollHandle.new();
    this.diffScroll = VirtualListScrollHandle.new();
    initChanges(this, cx);
    initViewer(this, cx);
    { const p = this.pv(); p.foldS = false; p.foldL = false; } // a fresh start shows the left two columns, whatever was folded before
    this.all = true; this.remotes = true; this.wide = false; this.graphMax = 160; this.scale = null;
    this.watchToken = 0; this.seenChange = shared("git-graph.changed");
    this.cols = withDefaults(); this.drag = null;
    this.detail = Number(shared("git-graph.details")) || 0; this.seenDetail = this.detail;
    this.seen = new Map(); this.commitDetails = new Map();
    // Fetch all: its progress for one Manygit folder, and each repository's last failure.
    this.fetchAll = null; this.fetchErrors = new Map();
    // Manygit's .git watchers, one per repository, kept while it's listed (see watchRepos).
    this.watched = new Set();
    // Herdr's agents per machine, for a row's "New … tab" (as its + menu lists them).
    this.agents = new Map();
    this.handle = cx.focus_handle();
    this.reset();
    this.refresh(cx);
    cx.timer.after(1500, (cx) => this.warm(cx));
    // Remote spaces can't be watched: poll them gently. New folders get read ahead.
    // The Manygit list re-reads too: edits in a working tree don't touch .git.
    cx.timer.every(15000, (cx) => { if (!this.watching || this.state === "workspace") this.refresh(cx, true, true); this.warm(cx); check(); });
    check();
  }

  key() { return JSON.stringify(location(this.folder)); }

  reset() {
    Object.assign(this, folderState());
    this.watchToken++; this.watching = null; this.picking = false;
  }

  // Leaving a folder keeps it as it was; coming back shows that at once, while refresh reads it again.
  enter(context) {
    if (this.context && ["ready", "empty", "norepo", "workspace"].includes(this.state)) {
      keep(this.seen, this.context, Object.fromEntries(Object.keys(folderState()).map((k) => [k, this[k]])), SEEN);
    }
    this.context = context; this.reset(); this.loading = null;
    const kept = this.seen.get(context);
    if (kept && (kept.state === "workspace" || (kept.state === "norepo" ? !kept.warmed : kept.scope === scopeOf(this)))) {
      Object.assign(this, kept);
      // A folder read ahead has its history but no table yet.
      if (this.root && !this.commits.length) this.build();
    }
  }

  // Like manygit: read the folders open in other spaces ahead, one at a time, so switching to one shows it at once.
  warm(cx) {
    if (this.folder || this.warming) return;
    const machineOf = new Map(spaces().flatMap((s) => s.tabs.map((tab) => [tab.id, s.machine ?? null])));
    const todo = new Map();
    for (const p of panes()) {
      if (!p.cwd) continue;
      const where = { cwd: p.cwd, on: machineOf.get(p.tab) ?? null };
      todo.set(JSON.stringify(where), where);
    }
    // Other machines answer slower, and may not answer at all: last.
    const order = [...todo].filter(([key]) => key !== this.context && !this.seen.has(key)).sort(([, a], [, b]) => (a.on ? 1 : 0) - (b.on ? 1 : 0));
    if (!order.length) return;
    this.warming = true;
    cx.spawn(async () => {
      try {
        for (const [key, { cwd, on }] of order) {
          const scope = scopeOf(this);
          const read = await readFolder(cwd, on, { all: this.all, remotes: this.remotes, limit: PAGE, status: false }).catch(() => null);
          if (read && key !== this.context && !this.seen.has(key) && scope === scopeOf(this)) {
            // A folder that isn't a repository may hold some: entering it searches (Manygit).
            keep(this.seen, key, { ...folderState(), state: read.state ?? "ready", ...read, warmed: read.state === "norepo" }, SEEN);
          }
        }
      } finally { this.warming = false; }
    });
  }
  // A load belongs to its folder: a new folder starts at once, and a slower
  // load for the old one finds itself stale and drops its result.
  // timer: the 15 s re-read, which doesn't search a folder again that held no repositories.
  refresh(cx, full = true, timer = false) {
    const { cwd, on } = location(this.folder), context = this.key();
    if (context !== this.context) { this.enter(context); full = true; }
    if (!cwd) { this.state = "nofolder"; return; }
    // A repository opened from the Manygit list loads in place of the folder.
    const { all, remotes, limit } = this, opened = this.opened;
    const loadKey = JSON.stringify([context, opened]);
    if (this.loading?.key === loadKey) { this.again = this.again === "full" || full ? "full" : "status"; return; }
    // Each load has its own id: opening a repository and coming back can't revive an older one.
    const id = this.loadSeq = (this.loadSeq ?? 0) + 1;
    this.loading = { key: loadKey, id }; this.again = null;
    const stale = () => this.loadSeq !== id || this.key() !== context;
    cx.spawn(async (cx) => {
      try {
        if (full || !this.root) {
          const read = await readFolder(opened ?? cwd, on, { all, remotes, limit });
          if (stale()) return;
          if (read.state === "norepo") {
            if (opened) { this.state = "error"; this.error = `${tilde(opened, on)} isn't a git repository any more.`; return; }
            await this.scan(cwd, on, stale, cx, timer); return;
          }
          if (!opened) this.workspace = null;
          if (!on) this.watch(read.root, context, cx);
          // A second look that finds nothing new leaves the table as it is.
          const shown = this.state === "ready" || this.state === "empty";
          if (shown && read.signature === this.signature && read.scope === this.scope && sameFiles(read.files, this.files)) return;
          Object.assign(this, read);
        } else {
          const status = await exec("git", [...READ, ...STATUS], { cwd: this.root, on: this.on });
          if (stale()) return;
          const files = status.code === 0 ? parseStatus(status.stdout) : [];
          if (sameFiles(files, this.files)) return;
          this.files = files;
        }
        this.build();
        if (this.selected === UNCOMMITTED && this.details) this.loadDetails(this.commits[0], cx);
      } catch (e) {
        if (!stale()) { this.state = "error"; this.error = String(e?.message ?? e); }
      } finally {
        if (this.loading?.id === id) {
          this.loading = null; cx.notify();
          if (this.again) this.refresh(cx, this.again === "full");
        }
      }
    });
  }

  // Manygit: find the repositories under cwd, then read each one's status.
  async scan(cwd, on, stale, cx, timer) {
    const depth = depthSetting();
    if (timer && this.state === "norepo" && this.cwd === cwd) return;
    if (unsearched(cwd, on ? null : home())) { this.reset(); Object.assign(this, { state: "norepo", cwd, on, skipped: true }); return; }
    const found = await exec("find", findArgs(cwd, depth), { on }).catch(() => ({ stdout: "" }));
    if (stale()) return;
    const repos = parseFound(cwd, found.stdout);
    if (!repos.length) { this.reset(); Object.assign(this, { state: "norepo", cwd, on }); return; }
    // The same list keeps its rows' statuses while they're read again.
    const same = this.workspace?.root === cwd, statuses = same ? this.statuses : new Map();
    if (!same) this.reset();
    this.workspace = { root: cwd, depth, repos }; this.statuses = statuses; this.cwd = cwd; this.on = on; this.state = "workspace";
    if (!on) { this.watching = "workspace"; this.watchRepos(repos, cx); }
    cx.notify();
    await pool(repos, 8, (repo) => this.readStatus(repo.path, on, stale, cx));
  }

  // on: the machine the list was read on, never whatever the panel shows by the time it runs.
  async readStatus(path, on, stale, cx) {
    if (stale()) return;
    const st = await readRepo(path, on, tagsShown()).catch((e) => ({ error: String(e?.message ?? e) }));
    if (stale() || !this.workspace) return;
    if (JSON.stringify(st) !== JSON.stringify(this.statuses.get(path))) { this.statuses.set(path, st); cx.notify(); }
  }

  // A commit, checkout or fetch in any listed repository updates its row (local
  // folders). One loop per repository, whoever asks: opening one and coming back
  // keeps them, and the loop of a repository no longer listed ends at its next change.
  watchRepos(repos, cx) {
    for (const { path } of repos) {
      if (this.watched.has(path)) continue;
      this.watched.add(path);
      cx.spawn(async (cx) => {
        try {
          for (;;) {
            const paths = await watchFolder(`${path}/.git`), ws = this.workspace;
            if (!ws || this.on || !ws.repos.some((r) => r.path === path)) break;
            const root = ws.root;
            if (paths.some((p) => isRefChange(p.replace(/\\/g, "/")) || /[/\\]index$/.test(p))) await this.readStatus(path, null, () => this.workspace?.root !== root, cx);
          }
        } catch {} // a worktree's .git is a file: its row updates with the list
        this.watched.delete(path);
      });
    }
  }

  // Manygit's fetch: every repository with a remote, 8 at a time, each row
  // updated as its fetch ends. It goes on in the background if you open a repository.
  fetchEvery(cx) {
    const ws = this.workspace;
    if (!ws || this.fetchAll?.root === ws.root) return;
    const repos = ws.repos.filter((r) => fetchable(this.statuses.get(r.path))), on = this.on;
    const run = this.fetchAll = { root: ws.root, done: 0, total: repos.length, failed: 0 };
    const stale = () => this.workspace?.root !== run.root;
    cx.spawn(async (cx) => {
      await pool(repos, 8, async (r) => {
        const out = await exec("env", FETCH, { cwd: r.path, on }).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
        if (out.code === 0) this.fetchErrors.delete(r.path);
        else { run.failed++; this.fetchErrors.set(r.path, (out.stderr || "git fetch failed").trim().split("\n").pop()); }
        run.done++;
        await this.readStatus(r.path, on, stale, cx);
        cx.notify();
      });
      if (this.fetchAll === run) this.fetchAll = null;
      const repositories = (n) => `${n} ${n === 1 ? "repository" : "repositories"}`;
      notify(run.failed ? { title: `Fetched ${run.total - run.failed} of ${repositories(run.total)}`, body: "The failed ones show git's error on their row.", level: "warning" }
        : { title: `Fetched ${repositories(run.total)}`, level: "success", timeout: 3000 });
      cx.notify();
    });
    cx.notify();
  }

  // A row's right-click: its remotes and the machine's agents are read first
  // (one quick git call), then the menu opens at the pointer.
  repoMenu(r, cx) {
    const st = this.statuses.get(r.path), on = this.on, where = on ?? "";
    cx.spawn(async (cx) => {
      const [remotes, agents] = await Promise.all([
        exec("git", REMOTES, { cwd: r.path, on }).then((o) => parseRemotes(o.stdout)).catch(() => []),
        // Herdr's + menu keeps the same list: use it at once rather than wait for the shell.
        this.agents.get(where) ?? shared("new-menu.agents")?.[where] ?? knownAgents({ on }).catch(() => []),
      ]);
      const installed = agents.filter((a) => a.installed);
      this.agents.set(where, agents);
      const web = webUrl((remotes.find((x) => x.name === "origin") ?? remotes[0])?.url ?? "");
      const ctx = { root: r.path, on, current: st?.detached ? null : st?.branch ?? null, head: st?.head ?? null, branches: [], remotes: remotes.map((x) => x.name) };
      const target = { kind: "repo", path: r.path, status: st, agents: installed, web };
      openOverlay({ mod: "git-graph", kind: "popup", at: "pointer", width: 268, height: menuHeight(menuFor(target, ctx)), props: { role: "menu", target, ctx } });
      // Ask again in the background, so a newly installed agent shows next time.
      knownAgents({ on }).then((a) => this.agents.set(where, a)).catch(() => {});
    });
  }

  open(path, cx) {
    const { workspace, statuses, cwd, on } = this;
    this.reset(); Object.assign(this, { workspace, statuses, cwd, on, opened: path, state: "loading" });
    this.refresh(cx); cx.notify();
  }

  back(cx) {
    const { workspace, statuses, cwd, on } = this;
    this.reset(); Object.assign(this, { workspace, statuses, cwd, on, state: "workspace" });
    this.refresh(cx); cx.notify();
  }

  // What the right-click menus need to know: the first-parent line from HEAD (where history can be rewritten),
  // each branch's upstream, and the remote's web address.
  menuFacts() {
    const byHash = new Map(this.base.map((c) => [c.hash, c])), chain = [];
    for (let h = this.head; h && byHash.has(h) && chain.length < 400;) { const c = byHash.get(h); chain.push({ h, n: c.parents.length, s: c.subject }); h = c.parents[0]; }
    const remote = this.remoteUrls.find((r) => r.name === "origin") ?? this.remoteUrls[0], web = remote ? webUrl(remote.url) : null;
    return { chain, upstreams: Object.fromEntries(this.localBranches.filter((b) => b.upstream).map((b) => [b.name, b.upstream])), web, webRemote: web ? remote.name : null };
  }

  build() {
    const commits = withUncommitted(withStashes(this.base, this.stashes), this.files.length, this.head);
    const tipOf = (ref) => commits.find((c) => c.refs?.some((r) => (r.kind === "branch" && `refs/heads/${r.name}` === ref) || (r.kind === "remote" && `refs/remotes/${r.name}` === ref)))?.hash;
    const { rows, width } = layoutLanes(commits, REMOTE_VIEW.pins.map(tipOf).filter(Boolean));
    this.commits = commits; this.rows = rows; this.lanes = width;
    this.labels = new Map(commits.map((c) => [c.hash, labelsOf(c, this.remotes)]));
    this.index = new Map(commits.map((c, i) => [c.hash, i]));
    this.ctx = { root: this.root, on: this.on, current: this.current, head: this.head, branches: this.branches, remotes: this.remoteNames,
      ...this.menuFacts(), view: { ...REMOTE_VIEW },
      latestStash: this.stashes?.[0] ? { ref: this.stashes[0].ref, hash: this.stashes[0].hash, short: this.stashes[0].hash.slice(0, 9) } : null };
    this.state = commits.length ? "ready" : "empty"; this.error = null;
    if (this.selected && !this.index.has(this.selected)) { this.selected = null; this.details = null; this.diff = null; this.onDeselect(); }
  }

  // Ref moves reload the history; other edits only the uncommitted row, at most every 1.5 s.
  watch(root, context, cx) {
    if (this.watching === root) return;
    this.watching = root;
    const token = this.watchToken;
    const loop = (dir, gitDir) => cx.spawn(async (cx) => {
      try {
        while (token === this.watchToken) {
          // Windows reports backslashes; the ref checks read slashes.
          const paths = (await watchFolder(dir)).map((p) => p.replace(/\\/g, "/"));
          if (token !== this.watchToken) return;
          if (paths.some((p) => (gitDir || inGitDir(p)) && isRefChange(p))) this.refresh(cx, true);
          else if (paths.some((p) => !gitDir && !inGitDir(p))) this.statusSoon(cx);
        }
      } catch { if (token === this.watchToken) this.watching = null; }
    });
    loop(root, false);
    // A linked worktree keeps its refs in the main checkout's .git.
    cx.spawn(async (cx) => {
      const common = (await exec("git", [...READ, "rev-parse", "--git-common-dir"], { cwd: root })).stdout.trim();
      const dir = /^([a-zA-Z]:)?[\\/]/.test(common) ? common : `${root}/${common}`;
      if (token === this.watchToken && this.key() === context && !dir.startsWith(`${root}/`)) loop(dir, true);
    });
  }

  statusSoon(cx) {
    if (this.statusTimer) return;
    this.statusTimer = true;
    cx.timer.after(Math.max(0, 1500 - (Date.now() - (this.lastStatus ?? 0))), (cx) => {
      this.statusTimer = false; this.lastStatus = Date.now(); this.refresh(cx, false);
    });
  }

  loadMore(cx) { this.limit += PAGE; this.refresh(cx); cx.notify(); }
  setScope(all, cx) { if (this.all !== all) { this.all = all; this.limit = PAGE; this.refresh(cx); } cx.notify(); }
  setRemotes(cx) { this.remotes = !this.remotes; this.refresh(cx); cx.notify(); }

  fetch(cx) {
    if (this.fetching || !this.ctx) return;
    this.fetching = true;
    const ctx = this.ctx;
    cx.spawn(async (cx) => {
      await perform({ type: "fetch" }, {}, ctx).catch(() => {});
      this.fetching = false; this.refresh(cx); cx.notify();
    });
    cx.notify();
  }

  // GitKraken's layout: with a commit open in a wide panel the graph keeps the left, the file's
  // split diff takes the middle and the commit's files sit on the right.
  // The four columns (refs, graph, before/after, details): see plan.js. First load: refs + graph. A selected commit adds
  // before/after + details. A folded column is a thin strip with an arrow; whatever you open fits, squeezing if it must.
  layout() {
    const raw = Math.floor(this.rawWidth ?? 0), p = this.pv();
    const key = [raw, this.state === "ready", Boolean(this.selected), !this.diffClosed, p.foldS, p.foldL, p.foldR, p.side, p.left, p.right].join("|");
    if (this._lay?.key !== key) {
      this._lay = { key, v: planColumns({ W: raw, hasSelection: Boolean(this.selected), diffOpen: !this.diffClosed, fold: { side: p.foldS, list: p.foldL, files: p.foldR }, pref: { side: p.side, list: p.left, files: p.right } }) };
    }
    return this._lay.v;
  }
  // Picking a commit for the first time folds refs and graph (the room goes to before/after + details); picking the
  // same commit again drops the right two columns and brings the left two back.
  onSelect(first) { const p = this.pv(); if (first) { p.foldS = true; p.foldL = true; this.savePv(); } }
  onDeselect() { const p = this.pv(); p.foldS = false; p.foldL = false; this.diffClosed = false; this.savePv(); }
  // The cross in the before / after header: that column goes away (it is not folded) and refs + graph open again.
  closeDiff(cx) { const p = this.pv(); this.diff = null; this.sel = null; this.diffClosed = true; p.foldS = false; p.foldL = false; this.savePv(); cx.notify(); }
  fit() { if (this.rawWidth != null) this.width = this.rawWidth; }
  sideW() { return this.layout().w.side ?? 0; }
  pv() { return (this._pv ??= { left: 0, right: 0, foldL: false, foldR: false, wrap: true, ...(shared("git-graph.panes") ?? {}) }); }
  savePv() { setShared("git-graph.panes", this.pv()); }
  filesW() { return this.layout().w.files ?? 0; }
  listW() { return this.layout().w.list ?? this.width; }
  // The room of the before / after panel.
  diffRoom() { return this.layout().w.diff ?? (this.width ?? 800); }
  isWide() { return (this.listW() ?? 0) >= 600; }
  graphWidth() { return this.cols.graph ? this.clampColumn("graph", this.cols.graph) : Math.min(Math.max(GRAPH_MIN, PAD * 2 + this.lanes * LANE), this.graphMax); }
  trailing() { return this.isWide() ? ["date", "author", "hash"] : ["date"]; }

  clampColumn(key, w) {
    const { min, max = (this.listW() ?? Infinity) * 0.7 } = COLUMNS[key];
    return Math.round(Math.max(min, Math.min(max, w)));
  }

  startDrag(key, e, cx) {
    cx.stop_propagation();
    if (e.click_count < 2) { this.drag = { key, x: e.position.x, from: key === "graph" ? this.graphWidth() : this.cols[key] }; return; }
    if (this.cols[key] !== COLUMNS[key].width) { this.cols = { ...this.cols, [key]: COLUMNS[key].width }; this.saveColumns(); cx.notify(); }
  }

  moveDrag(e, cx) {
    const d = this.drag;
    if (!d) return;
    if (d.axis === "y") {
      const h = this.clampDetail(d.from - (e.position.y - d.y) / this.unit());
      if (h !== this.detail) { this.detail = h; d.moved = true; cx.notify(); }
      return;
    }
    if (d.axis === "c") {
      const h = Math.round(Math.max(190, Math.min(560, d.from - (e.position.y - d.y) / this.unit())));
      if (h !== this.pv().cmH) { this.pv().cmH = h; d.moved = true; cx.notify(); }
      return;
    }
    if (d.axis === "d") {
      const h = Math.round(Math.max(40, Math.min(400, d.from + (e.position.y - d.y) / this.unit())));
      if (h !== this.pv().descH) { this.pv().descH = h; d.moved = true; cx.notify(); }
      return;
    }
    if (d.axis === "h") {
      const dx = (e.position.x - d.x) / this.unit();
      this.hx = Math.max(0, Math.min(d.max, Math.round(d.from + dx * d.ratio)));
      cx.notify();
      return;
    }
    if (d.axis === "p") {
      const p = this.pv(), dx = (e.position.x - d.x) / this.unit();
      const w = Math.round(d.side === "right" ? d.from - dx : d.from + dx);
      if (w !== p[d.side]) { p[d.side] = w; d.moved = true; cx.notify(); }
      return;
    }
    const w = this.clampColumn(d.key, d.from + COLUMNS[d.key].side * (e.position.x - d.x) / this.unit());
    if (w !== this.cols[d.key]) { this.cols = { ...this.cols, [d.key]: w }; d.moved = true; cx.notify(); }
  }

  endDrag(cx) {
    this.mmDrag = false;
    if (this.sel?.dragging) { this.sel.dragging = false; cx.notify(); }
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.moved) { if (d.axis === "y") this.saveDetail(); else if (d.axis === "p" || d.axis === "d" || d.axis === "c") this.savePv(); else if (d.axis !== "h") this.saveColumns(); }
    cx.notify();
  }

  saveColumns() { this.seenCols = JSON.stringify(this.cols); setShared("git-graph.columns", this.cols); }

  // The details strip's height (it holds the diff too): a dragged height, else what the list leaves.
  clampDetail(h) {
    const room = Math.max(DETAIL_MIN, (this.height ?? 900) - CHROME_H - DETAIL_ROWS * this.rowH());
    return Math.round(Math.max(DETAIL_MIN, Math.min(room, h)));
  }
  detailHeight() {
    if (this.detail > 0) return this.clampDetail(this.detail);
    // The room the history leaves: a short history hands it all to the strip, a long one keeps 320
    // and a short pane gets whatever fits rather than clipping the list.
    const rows = (this.commits.length + (this.hasMore ? 1 : 0)) * this.rowH();
    return this.clampDetail(Math.max(DETAIL_DEFAULT, (this.height ?? 900) - CHROME_H - rows));
  }
  startDetailDrag(e, cx) {
    cx.stop_propagation();
    if (e.click_count >= 2) { this.detail = 0; this.seenDetail = 0; setShared("git-graph.details", 0); cx.notify(); return; }
    this.drag = { axis: "y", y: e.position.y, from: this.detailHeight() };
  }
  saveDetail() { this.seenDetail = this.detail; setShared("git-graph.details", this.detail); }
  // Where the description column ends: labels past it are clipped, so not clickable.
  labelLimit() {
    if (!this.width) return Infinity;
    return this.listW() - 2 - 10 - this.trailing().reduce((n, k) => n + this.cols[k] + LABEL.GAP, 0);
  }
  // Pointer positions come in window units; layout sizes are these units times the zoom.
  unit() { return this.scale ?? settings().zoom ?? 1; }

  // A row is a whole number of screen pixels (21.6 at zoom 0.9 leaves hairline gaps between rows): rowPx is that,
  // rowH the same in the units an element's h() takes (the zoom scales it back).
  rowPx() { return Math.max(1, Math.round(ROW * (settings().zoom ?? 1))); }
  rowH() { return this.rowPx() / (settings().zoom ?? 1); }
  // The list's row height: units where Herdr zooms lists (rowH, still a whole number
  // of pixels once zoomed), screen pixels before.
  listRow() { return listsZoom() ? this.rowH() : this.rowPx(); }
  // What the lines' coordinates are multiplied by: nothing where Herdr zooms them itself.
  pathScale() { return listsZoom() ? 1 : this.unit(); }

  // A left press, then on release the list names the row: together, a click on a label.
  clicked(key, cx) {
    const press = this.press; this.press = null;
    if (key === "more") return this.loadMore(cx);
    const commit = this.commits[this.index.get(key)];
    if (!commit) return;
    if (press?.count >= 2) {
      const hit = hitLabel(this.labels.get(key), press.x, this.graphWidth(), this.labelLimit());
      if (hit) this.checkout(hit.part, cx);
      return;
    }
    this.pick(commit, cx);
  }

  checkout(part, cx) {
    const ctx = this.ctx;
    if (part.kind === "branch" && part.name !== ctx.current) cx.spawn(async () => { await perform({ type: "checkout", name: part.name }, {}, ctx); });
    else if (part.kind === "remote") {
      const branch = part.name.slice(part.name.indexOf("/") + 1);
      if (ctx.branches.includes(branch)) { if (branch !== ctx.current) cx.spawn(async () => { await perform({ type: "checkout", name: branch }, {}, ctx); }); }
      else openDialog({ type: "checkoutRemote", name: part.name, remote: part.name.slice(0, part.name.indexOf("/")), branch }, ctx);
    }
  }

  contextMenu(key, e, cx) {
    const commit = this.commits[this.index.get(key)];
    if (!commit || !this.ctx) return;
    if (e.bounds?.height) this.scale = e.bounds.height / this.rowH();
    const x = (e.local_position?.x ?? 0) / this.unit();
    const hit = commit.uncommitted ? null : hitLabel(this.labels.get(key), x, this.graphWidth(), this.labelLimit());
    const target = commit.uncommitted ? { kind: "uncommitted", commit: brief(commit), staged: this.files.some((f) => f.staged) }
      : hit && hit.part.kind !== "head" ? { kind: hit.part.kind, name: hit.part.name, commit: brief(commit) }
      : { kind: "commit", commit: brief(commit) };
    const items = menuFor(target, this.ctx);
    openOverlay({ mod: "git-graph", kind: "popup", at: "pointer", width: 268, height: menuHeight(items), props: { role: "menu", target, ctx: this.ctx } });
  }

  pick(commit, cx) {
    if (this.dv && this.selected !== commit.hash) this.dv.overlay = null;
    if (this.edit && this.edit.hash !== commit.hash) this.edit = null;
    if (this.cmp && this.cmp !== commit.hash) this.cmp = null;
    if (this.selected === commit.hash) { this.selected = null; this.details = null; this.diff = null; this.onDeselect(); cx.notify(); return; }
    const first = !this.selected && !this._reselect;
    this.selected = commit.hash; this.details = null; this.diff = null;
    if (first) this.onSelect(true);
    this.loadDetails(commit, cx);
    this.handle.focus();
    cx.notify();
  }

  // In-place message editing (props of the Details pane): the boxes start from the commit's whole message.
  startEdit(commit, cx) {
    const full = this.details?.message ?? commit.subject, [first, ...rest] = full.split("\n");
    const summary = InputState.new({ value: first }), desc = TextareaState.new({ value: rest.join("\n").trim(), rows: 6 });
    summary.on("change", (_e, cx) => cx.notify()); desc.on("change", (_e, cx) => cx.notify());
    this.edit = { hash: commit.hash, short: commit.hash.slice(0, 9), subject: commit.subject, summary, desc, busy: false };
    summary.focus();
    cx.notify();
  }

  saveEdit(cx) {
    const e = this.edit, ctx = this.ctx;
    if (!e || e.busy || !ctx) return;
    e.busy = true; cx.notify();
    cx.spawn(async (cx) => {
      const r = await perform({ type: "editMessage", hash: e.hash, short: e.short, subject: e.subject }, { message: e.summary.value(), description: e.desc.value() }, ctx);
      if (this.edit === e) { if (r.ok) this.edit = null; else e.busy = false; }
      cx.notify();
    });
  }

  autoDiff(commit, cx) {
    let f = this.details?.files?.[0];
    if (commit.uncommitted) { const l = changeLists(this.files), first = l.unstaged[0] ?? l.staged[0]; f = first && { ...first, section: l.unstaged[0] ? "unstaged" : "staged" }; }
    if (this.wantFile && this.details?.files?.some((x) => x.path === this.wantFile)) { f = this.details.files.find((x) => x.path === this.wantFile); this.wantFile = null; }
    if (f && !this.diff && !this.diffClosed) this.openDiff(commit, f, cx);
  }

  loadDetails(commit, cx) {
    const hash = commit.hash, git = (args) => exec("git", [...READ, ...args], { cwd: this.root, on: this.on });
    // Compared with the working directory: the files that differ now, not what the commit changed.
    if (this.cmp === hash) {
      cx.spawn(async (cx) => {
        try {
          const opts = ["diff", "--no-renames", "--no-ext-diff"];
          const [st, ns] = await Promise.all([git([...opts, "--name-status", hash]), git([...opts, "--numstat", hash])]);
          if (st.code !== 0) throw new Error(st.stderr.trim());
          const files = joinFiles(st.stdout, ns.stdout);
          if (this.selected === hash) { this.details = { files: files.slice(0, 500), more: Math.max(0, files.length - 500), message: commit.subject, compare: true }; this.autoDiff(commit, cx); }
        } catch (e) { if (this.selected === hash) this.details = { error: String(e?.message ?? e) }; }
        cx.notify();
      });
      return;
    }
    const key = `${this.on}\0${this.root}\0${hash}`, known = !commit.uncommitted && this.commitDetails.get(key);
    if (known) { this.details = known; this.autoDiff(commit, cx); return; }
    cx.spawn(async (cx) => {
      try {
        let details;
        if (commit.uncommitted) {
          const numstat = this.head ? await git(["diff", "--no-renames", "--no-ext-diff", "--numstat", "HEAD"]) : { stdout: "" };
          const stats = joinFiles(this.files.map((f) => `${f.status}\t${f.path}`).join("\n"), numstat.stdout);
          // joinFiles keeps only status and counts: carry the untracked mark so a new file shows its contents.
          const untracked = new Set(this.files.filter((f) => f.untracked).map((f) => f.path));
          for (const f of stats) if (untracked.has(f.path)) f.untracked = true;
          details = { files: stats.slice(0, 500), more: Math.max(0, stats.length - 500) };
        } else {
          const args = fileArgs(commit);
          const [body, status, numstat] = await Promise.all([git(["show", "-s", "--format=%an%x1f%ae%x1f%cn%x1f%ct%x1f%B", hash]), git(args.status), git(args.numstat)]);
          if (body.code !== 0) throw new Error(body.stderr.trim());
          const [author, email, committer, committed, message] = body.stdout.split("\x1f");
          const files = joinFiles(status.stdout, numstat.stdout);
          details = { author, email, committer, committed: Number(committed), message: (message ?? "").trim(), files: files.slice(0, 500), more: Math.max(0, files.length - 500) };
          keep(this.commitDetails, key, details, DETAILS);
        }
        if (this.selected === hash) { this.details = details; this.autoDiff(commit, cx); }
      } catch (e) { if (this.selected === hash) this.details = { error: String(e?.message ?? e) }; }
      cx.notify();
    });
  }

  openDiff(commit, file, cx) {
    if (this.diffClosed) { this.diffClosed = false; this.onSelect(true); } // reopened by a click: it takes the room again
    this.diff = { path: file.path, section: file.section, status: file.status, untracked: file.untracked, rows: null, width: 300 }; this.hx = 0; this.sel = null;
    loadView(this, cx); // the whole file, blame or history, when one of those is showing
    const hash = commit.hash;
    cx.spawn(async (cx) => {
      let rows;
      try {
        if (commit.uncommitted && file.untracked) {
          const text = await readTextFile(`${this.root}/${file.path}`, { on: this.on }).catch(() => null);
          rows = text === null || text.includes("\0") ? [{ kind: "", text: "Binary or unreadable file" }]
            : diffRows(`@@ -0,0 +1 @@\n${text.slice(0, 400000).split("\n").slice(0, 3000).map((l) => `+${l}`).join("\n")}`);
        } else {
          const view = [...(this.dv.full ? ["-U100000"] : []), ...(this.dv.ws ? ["-w"] : [])];
          const opts = ["--no-color", "--no-ext-diff", "--no-textconv", ...view];
          const args = commit.uncommitted && file.section === "staged" ? ["diff", "--cached", ...opts, "--", file.path]
            : commit.uncommitted && file.section === "unstaged" ? ["diff", ...opts, "--", file.path]
            : this.cmp === commit.hash ? ["diff", ...opts, commit.hash, "--", file.path] : diffArgs(commit, file.path, view);
          const r = await exec("git", [...READ, ...args], { cwd: this.root, on: this.on });
          if (r.code !== 0) throw new Error(r.stderr.trim());
          rows = diffRows(r.stdout, this.dv.full ? 50000 : 3000) ?? [{ kind: "", text: file.binary ? "Binary file changed" : "No text changes" }];
        }
      } catch (e) { rows = [{ kind: "", text: `Can't show this diff: ${e?.message ?? e}` }]; }
      if (this.selected === hash && this.diff?.path === file.path && this.diff?.section === file.section) {
        this.diff = { path: file.path, section: file.section, status: file.status, untracked: file.untracked, rows, width: rows.reduce((w, r) => Math.max(w, r.text.length * 7.4 + 90), 300) };
      }
      cx.notify();
    });
    cx.notify();
  }

  // ---- drawing

  graphCell(row, commit, colors, t, width) {
    const x = (lane) => PAD + lane * LANE + LANE / 2, y = (v) => v * this.rowH(), paths = new Map();
    // Elements are scaled by the zoom; before Herdr 0.1.12 a list's paint_path wasn't, so the lines scale to match the dots.
    const z = this.pathScale(), px = (lane) => x(lane) * z, py = (v) => y(v) * z;
    // One stroked path per color: a row is a handful of paints, however many lanes cross it.
    for (const [a, ya, b, yb, c, dashed] of row.segments) {
      const color = dashed ? t.dim : colors[c % colors.length], key = `${color}${dashed ? "-" : ""}`;
      let p = paths.get(key)?.p ?? (dashed ? PathBuilder.stroke(1.5 * z).dash_array([3 * z, 3 * z]) : PathBuilder.stroke(1.5 * z));
      p = p.move_to(px(a), py(ya));
      if (a === b) p = p.line_to(px(b), py(yb));
      else { const mid = (py(ya) + py(yb)) / 2; p = p.cubic_bezier_to(px(b), py(yb), px(a), mid, px(b), mid); }
      paths.set(key, { p, color });
    }
    const color = commit.uncommitted ? t.dim : colors[row.lane % colors.length];
    const dot = div().absolute().left(x(row.lane) - 4).top(this.rowH() / 2 - 4).size(8).rounded(4);
    return div().relative().flex_none().w(width).h(this.rowH()).overflow_hidden()
      .children([...paths.values()].map(({ p, color }) => window.paint_path(p.build(), color).absolute().top(0).left(0).size_full()))
      // HEAD is a ring, as in Git Graph; uncommitted changes a gray one.
      .child(commit.head || commit.uncommitted ? dot.bg(t.background).border(2).border_color(color) : dot.bg(color));
  }

  label(label, color, t, mono) {
    const current = label.kind === "branch" && label.head;
    const edge = label.kind === "tag" ? t.ansi3 : label.kind === "stash" ? t.ansi5 : label.kind === "head" ? t.accent : color;
    return h_flex().flex_none().w(label.width).h(18).rounded(5).border_1().border_color(edge).overflow_hidden()
      .when(current, (e) => e.bg(color)).when(label.kind === "head", (e) => e.bg(t.accent))
      .children(label.parts.map((part, i) => {
        const fg = current || part.kind === "head" ? t.background : part.kind === "tag" ? t.ansi3 : part.kind === "stash" ? t.ansi5 : i > 0 ? t.muted : t.foreground;
        const glyph = part.kind === "branch" ? (part.head ? "check" : "branch") : part.kind === "tag" ? "tag" : part.kind === "stash" ? "stash" : "cloud";
        return h_flex().w(part.width).h_full().flex_none().px(LABEL.PAD).gap(3).items_center().overflow_hidden()
          .when(i > 0, (e) => e.border_l(1).border_color(edge).bg(current ? t.background + "33" : edge + "1f"))
          .when(Boolean(part.icon), (e) => e.child(svg(icon(glyph)).size(10).flex_none().text_color(fg)))
          .child(div().font_family(mono).text_size(LABEL.FONT).when(current, (e) => e.font_semibold()).text_color(fg).child(part.text));
      }));
  }

  row(i, t, colors, mono, width) {
    const commit = this.commits[i], row = this.rows[i], color = colors[row.lane % colors.length];
    // Merge commits are muted, as Git Graph does by default.
    const fg = commit.uncommitted ? t.muted : commit.parents.length > 1 ? t.dim : t.foreground;
    return h_flex().id(`c-${commit.hash}`).w_full().h(this.rowH()).flex_none().pr(10).gap(LABEL.GAP).items_center().overflow_hidden()
      .when(commit.head, (e) => e.bg(color + "14")).when(this.selected === commit.hash, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .child(this.graphCell(row, commit, colors, t, width))
      // Labels and description clip together, so many labels never push the fixed columns out.
      .child(h_flex().flex_1().min_w(0).h_full().gap(LABEL.GAP).items_center().overflow_hidden()
        .children(this.labels.get(commit.hash).map((l) => this.label(l, color, t, mono)))
        .child(div().flex_1().min_w(0).truncate().text_color(fg).when(commit.head, (e) => e.font_semibold()).child(commit.subject)))
      .child(div().w(this.cols.date).flex_none().text_right().truncate().text_color(t.dim).child(commit.uncommitted ? "*" : ago(commit.time)))
      .when(this.isWide(), (e) => e
        .child(div().w(this.cols.author).flex_none().truncate().text_color(t.muted).child(commit.uncommitted ? "*" : commit.author))
        .child(div().w(this.cols.hash).flex_none().font_family(mono).text_size(11).text_color(t.dim).child(commit.uncommitted ? "*" : commit.hash.slice(0, 9))));
  }

  iconButton(id, glyph, label, tip, active, action, t) {
    return h_flex().id(id).tooltip(label).accessibility_label(label).h(24).px(6).gap(5).flex_none().items_center().rounded(6).text_size(11.5).cursor_pointer()
      .text_color(active ? t.foreground : t.muted).when(active, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action)
      .child(svg(icon(glyph)).size(13).flex_none()).when(Boolean(tip), (e) => e.child(tip));
  }

  header(t) {
    const ready = this.state === "ready" || this.state === "empty", ws = this.workspace;
    const where = this.current ?? (this.head ? `detached at ${this.head.slice(0, 9)}` : null);
    // Opened from the Manygit list: "‹ Manygit" goes back to it, the repository's name
    // drops the same rows down over the graph to switch to another.
    const repo = ws && this.opened ? ws.repos.find((r) => r.path === this.opened) : null;
    const settingsShown = this.state === "workspace" || (this.state === "norepo" && !this.skipped);
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .when(!repo, (e) => e.child(div().text_size(13).font_semibold().child(ws ? "Manygit" : "Git")))
      .when(Boolean(repo), (e) => e
        .child(h_flex().id("graph-back").tooltip("Back to repositories").accessibility_label("Back to repositories").h(24).pl(2).pr(6).gap(3).flex_none().items_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.back(cx))
          .child(svg(icon("back")).size(14).flex_none().text_color(t.muted)).child(div().text_size(13).font_semibold().child("Manygit")))
        .child(h_flex().id("graph-repository").tooltip("Switch repository").accessibility_label("Switch repository").h(22).px(7).gap(5).min_w(0).items_center().rounded(6).cursor_pointer()
          .bg(this.picking ? t.selected : t.raised).text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.togglePicker(cx))
          .child(svg(icon("folder")).size(12).flex_none()).child(div().min_w(0).truncate().text_size(11.5).font_semibold().child(repo.name))))
      .when(ready && Boolean(where), (e) => e.child(h_flex().h(22).px(7).gap(5).min_w(0).items_center().rounded(6).bg(t.accent + "26").text_color(t.accent)
        .child(svg(icon(this.current ? "branch" : "commit")).size(12).flex_none()).child(div().min_w(0).truncate().text_size(11.5).font_semibold().child(where))))
      .when(this.state === "workspace", (e) => e.child(div().flex_none().text_size(11.5).text_color(t.dim).child(count(ws.repos.length, "repo"))))
      .child(div().flex_1())
      // A newer release: a dot, and the update window on click.
      .when(Boolean(available()), (e) => e.child(h_flex().id("graph-update").tooltip("View graph update").accessibility_label("View graph update").h(24).px(7).gap(5).flex_none().items_center().rounded(6).text_size(11.5)
        .cursor_pointer().text_color(t.accent).hover((s) => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => openUpdate()).child(div().size(6).rounded(3).bg(t.accent)).child("Update Graph")))
      .when(this.state === "workspace", (e) => {
        const run = this.fetchAll?.root === ws.root ? this.fetchAll : null;
        return e.child(this.iconButton("graph-fetch-all", "fetch", "Fetch all repositories", run ? `Fetching ${run.done}/${run.total}…` : "Fetch all", Boolean(run), (_e, cx) => this.fetchEvery(cx), t));
      })
      .when(this.state !== "nofolder", (e) => e.child(this.iconButton("graph-refresh", "refresh", "Refresh repository data", null, false, (_e, cx) => this.refresh(cx), t)))
      .when(settingsShown, (e) => e.child(this.iconButton("graph-settings", "settings", "Graph settings", null, false, () => this.openSettings(), t)));
  }

  openSettings() {
    openOverlay({ mod: "git-graph", kind: "popup", at: "pointer", width: 240, height: 92, props: { role: "settings" } });
  }

  // Manygit's repository pane: grouped by folder, each row its branch, uncommitted
  // changes and how it stands against its upstream. A click opens its graph.
  repoRows(t) {
    const repos = this.workspace.repos, grouped = repos.some((r) => r.group);
    const rows = [];
    let height = 8;
    repos.forEach((r, i) => {
      if (grouped && r.group !== repos[i - 1]?.group) {
        rows.push(div().h(26).flex_none().px(14).pt(9).text_size(11).text_color(t.dim).truncate().child(r.group ? `${r.group}/` : "./"));
        height += 26;
      }
      rows.push(this.repoRow(r, i, grouped, t));
      height += 34;
    });
    return { rows, height };
  }

  workspaceList(t) {
    return v_flex().id(`${this.listId}-repos`).flex_1().min_h(0).py(4).overflow_y_scrollbar().children(this.repoRows(t).rows);
  }

  // The dropdown under the header while a repository is open: at most 260px, scrolling.
  picker(t) {
    const { rows, height } = this.repoRows(t);
    return v_flex().id(`${this.listId}-picker`).h(Math.min(height, 260)).flex_none().py(4).overflow_y_scrollbar()
      .bg(t.raised).border_b(1).border_color(t.border).children(rows);
  }

  // Opening it reads every row again, since the list stopped watching while the graph showed.
  togglePicker(cx) {
    this.picking = !this.picking;
    if (this.picking) {
      const { repos, root } = this.workspace, on = this.on;
      cx.spawn((cx) => pool(repos, 8, (r) => this.readStatus(r.path, on, () => this.workspace?.root !== root, cx)));
    }
    cx.notify();
  }

  // The name with its status right after it, the branch on the right (as PR #2's
  // picker). Under a folder heading the row steps in, to read as inside it.
  repoRow(r, i, indent, t) {
    const st = this.statuses.get(r.path), fetchError = this.fetchErrors.get(r.path), sync = syncOf(st, fetchError), here = r.path === this.opened;
    // ↑ and ↓ as Herdr's Spaces list draws them (ansi2, ansi1); in sync shows nothing.
    const counts = ["ahead", "behind", "diverged"].includes(sync.kind) && !fetchError;
    const color = { loading: t.dim, error: t.ansi1, unpushed: t.ansi1, gone: t.ansi1, local: t.dim }[sync.kind];
    const label = counts || sync.kind === "ok" ? null : fetchError ? sync.text : { unpushed: "not pushed", error: "error" }[sync.kind] ?? sync.text;
    // A failure (reading it, or its last fetch) shows git's words where the branch goes.
    const problem = st?.error ?? fetchError;
    const branch = st && !problem ? (st.detached ? "detached" : st.branch) : null, tag = !problem && tagsShown() && st?.tag;
    return h_flex().id(`graph-repo-${i}`).h(34).flex_none().pl(indent ? 28 : 14).pr(14).gap(10).items_center().cursor_pointer()
      .when(here, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { if (here) { this.picking = false; cx.notify(); } else this.open(r.path, cx); })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); if (st && !st.error) this.repoMenu(r, cx); })
      .child(div().min_w(0).truncate().text_size(11.5).text_color(here ? t.accent : t.foreground).child(r.name))
      .child(h_flex().flex_none().gap(5).items_center().text_size(11.5)
        .when(st?.dirty > 0, (e) => e.child(h_flex().mr(2).gap(4).items_center().text_color(t.blocked)
          .child(div().size(6).rounded(3).bg(t.blocked)).child(String(st.dirty))))
        .when(counts && st.ahead > 0, (e) => e.child(div().text_color(t.ansi2).child(`\u2191${st.ahead}`)))
        .when(counts && st.behind > 0, (e) => e.child(div().text_color(t.ansi1).child(`\u2193${st.behind}`)))
        .when(Boolean(label), (e) => e.child(div().text_color(color).child(label))))
      .child(div().flex_1())
      // The newest tag, just before the branch (Show tags).
      .when(Boolean(tag), (e) => e.child(h_flex().flex_none().max_w(120).gap(4).items_center().text_color(t.dim)
        .child(svg(icon("tag")).size(11).flex_none()).child(div().min_w(0).truncate().text_size(11).child(tag))))
      .when(Boolean(branch), (e) => e.child(h_flex().flex_none().max_w(200).gap(5).items_center().text_color(t.muted)
        .child(svg(icon("branch")).size(12).flex_none()).child(div().min_w(0).truncate().text_size(11).child(branch))))
      .when(Boolean(problem), (e) => e.child(div().flex_none().max_w(200).truncate().text_size(11).text_color(t.ansi1).child(problem)));
  }


  openSearch() {
    if (!this.ctx) return;
    openOverlay({ mod: "git-graph", kind: "popup", at: "pointer", width: 460, height: 440, props: { role: "search", ctx: this.ctx } });
  }

  // A hit in the search popup: show that commit, loading older history until it's there.
  tryReveal(cx) {
    const hash = this.pendingReveal, i = this.index.get(hash);
    if (i !== undefined) {
      this.pendingReveal = null; this.revealBase = null;
      const was = Boolean(this.selected); // a re-pick of the commit already open must not fold the columns again
      if (this.cmpNext === hash) { this.cmp = hash; this.cmpNext = null; if (this.selected === hash) { this.selected = null; } }
      if (this.selected !== hash) { this._reselect = was; this.pick(this.commits[i], cx); this._reselect = false; }
      try { this.listScroll.scroll_to_item(i, "center"); } catch { /* the list isn't drawn yet: the commit is still selected */ }
      return;
    }
    if (this.base === this.revealBase) return;
    this.revealBase = this.base;
    if (this.hasMore && this.limit < 6000) cx.spawn(async (cx) => this.loadMore(cx));
    else { this.pendingReveal = null; notify({ title: "Commit not in the graph", body: "It isn't on a branch, tag or remote the graph shows.", level: "warning" }); }
  }

  openMenu(target) {
    const items = menuFor(target, this.ctx);
    openOverlay({ mod: "git-graph", kind: "popup", at: "pointer", width: 268, height: menuHeight(items), props: { role: "menu", target, ctx: this.ctx } });
  }

  // "commit: <sha>": hovering the sha offers Copy, clicking the sha copies it ("Copied" stays until the pointer leaves).
  shaBox(commit, t, mono) {
    const shown = this.shaHover || this.shaLeaving;
    return h_flex().flex_1().min_w(0).items_center().gap(6).font_family(mono).text_size(11)
      .child(div().flex_none().text_color(t.dim).child("commit:"))
      .child(div().id("graph-sha").flex_none().px(4).py(1).rounded(4).cursor_pointer().text_color(this.shaCopied ? t.ansi2 : t.accent).hover((s) => s.bg(t.hover))
        .on_hover((hovered, cx) => {
          if (hovered) { this.shaHover = true; this.shaLeaving = false; }
          else { this.shaHover = false; this.shaLeaving = true; cx.timer.after(220, (cx) => { if (!this.shaHover) { this.shaLeaving = false; this.shaCopied = false; cx.notify(); } }); }
          cx.notify();
        })
        .on_click((_e, cx) => { cx.write_to_clipboard(commit.hash); this.shaCopied = true; cx.notify(); })
        .child(commit.hash.slice(0, 9)))
      .when(shown, (e) => e.child(div().flex_none().px(6).py(1).rounded(4).bg(t.raised).border_1().border_color(t.border).text_size(10.5)
        .text_color(this.shaCopied ? t.ansi2 : t.muted).when(!this.shaHover, (x) => x.opacity(0.4)).child(this.shaCopied ? "Copied \u2713" : "Copy")));
  }

  // A sidebar row names a ref: click shows its commit in the graph, double-click is its main action.
  revealRef(kind, name, cx) {
    const c = this.commits.find((x) => x.refs.some((r) => r.kind === kind && r.name === name));
    if (c) this.pick(c, cx);
  }

  // GitKraken's left column: local and remote branches, stashes, tags, worktrees.
  sidebar(t) {
    const p = this.pv(), sec = (p.sec ??= { local: true, remote: true, stash: true, tags: false, wt: true }), ctx = this.ctx;
    const blank = { hash: "", parents: [], subject: "" };
    const header = (key, title, n, add) => h_flex().id(`sb-h-${key}`).h(26).flex_none().px(10).gap(6).items_center().cursor_pointer().text_size(10.5).text_color(t.dim)
      .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { sec[key] = !sec[key]; this.savePv(); cx.notify(); })
      .child(div().w(10).child(sec[key] ? "▾" : "▸")).child(div().flex_1().font_semibold().child(title.toUpperCase())).child(div().child(String(n)))
      .when(Boolean(add), (e) => e.child(div().id(`sb-add-${key}`).px(4).rounded(4).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => add()).child("＋")));
    const row = (id, glyph, label, extra, o = {}) => h_flex().id(`sb-${id}`).h(24).flex_none().pl(o.indent ?? 22).pr(8).gap(6).items_center().cursor_pointer().text_size(12)
      .text_color(o.current ? t.accent : t.foreground).when(Boolean(o.current), (e) => e.font_semibold()).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (e, cx) => { if (e.click_count >= 2) o.onDouble?.(cx); else o.onClick?.(cx); })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); if (o.menu) this.openMenu(o.menu); })
      .child(svg(icon(glyph)).size(11).flex_none().text_color(o.current ? t.accent : t.dim))
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(Boolean(extra), (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(extra)));
    const f = this.filterText ?? "", keep = (name) => !f || String(name).toLowerCase().includes(f);
    const parts = [h_flex().id("sb-filter-box").h(36).flex_none().px(8).items_center().on_mouse_down("left", () => this.filter.focus()).child(Input.new(this.filter).flex_1().h(26).px(8).rounded(6).border_1().border_color(t.border).bg(t.raised).text_size(11.5).text_color(t.foreground))];
    parts.push(header("local", "Local", this.localBranches.length, () => openDialog({ type: "createBranch", hash: this.head, short: (this.head ?? "").slice(0, 9) }, ctx)));
    if (sec.local) for (const b of this.localBranches.filter((x) => keep(x.name))) {
      parts.push(row(`l-${b.name}`, b.head ? "check" : "branch", b.name, `${b.ahead ? `↑${b.ahead}` : ""}${b.ahead && b.behind ? " " : ""}${b.behind ? `↓${b.behind}` : ""}`, {
        current: b.head, onClick: (cx) => this.revealRef("branch", b.name, cx),
        onDouble: () => { if (!b.head) perform({ type: "checkout", name: b.name }, {}, ctx); }, menu: { kind: "branch", name: b.name, commit: blank } }));
    }
    parts.push(header("remote", "Remote", this.remoteNames.length));
    if (sec.remote) {
      const open = (sec.remotes ??= {}), view = shared("git-graph.remoteView") ?? {};
      for (const remote of this.remoteNames) {
        const url = this.remoteUrls.find((r) => r.name === remote)?.url ?? "", web = url ? webUrl(url) : null;
        const hidden = (view.hide ?? []).includes(remote), solo = view.solo === remote, expanded = open[remote] !== false;
        const branches = this.remoteBranches.filter((n) => n.startsWith(`${remote}/`) && keep(n));
        const menu = { kind: "remoteRepo", remote, url, web, current: this.current, hidden, solo, commit: blank };
        parts.push(h_flex().id(`sb-rr-${remote}`).h(26).flex_none().pl(14).pr(6).gap(6).items_center().cursor_pointer().text_size(12).hover((s) => s.bg(t.hover))
          .when(hidden, (e) => e.text_color(t.dim))
          .on_hover((h, cx) => { this.hoverRow = h ? remote : (this.hoverRow === remote ? null : this.hoverRow); cx.notify(); })
          .on_mouse_down("left", (_e, cx) => { open[remote] = !expanded; this.savePv(); cx.notify(); })
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openMenu(menu); })
          .child(div().w(10).text_size(10).text_color(t.dim).child(expanded ? "▾" : "▸"))
          .child(svg(icon("cloud")).size(12).flex_none().text_color(hidden ? t.dim : t.ansi2))
          .child(div().flex_1().min_w(0).truncate().child(remote))
          .when(solo, (e) => e.child(div().flex_none().text_size(10).text_color(t.accent).child("solo")))
          .when(hidden, (e) => e.child(div().flex_none().text_size(10).text_color(t.dim).child("hidden")))
          .child(div().flex_none().text_size(10.5).text_color(t.dim).child(String(branches.length)))
          .child(div().id(`sb-rr-more-${remote}`).w(18).h(20).flex_none().flex().items_center().justify_center().rounded(4).text_color(t.muted).cursor_pointer()
            .when(this.hoverRow !== remote, (e) => e.opacity(0))
            .hover((s) => s.bg(t.raised).text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => this.openMenu(menu)).child("⋮")));
        if (expanded) for (const name of branches) {
          const branch = name.slice(remote.length + 1);
          parts.push(row(`r-${name}`, "branch", branch, "", { indent: 34, onClick: (cx) => this.revealRef("remote", name, cx),
            onDouble: () => { if (ctx.branches.includes(branch)) { if (branch !== ctx.current) perform({ type: "checkout", name: branch }, {}, ctx); }
              else openDialog({ type: "checkoutRemote", name, remote, branch }, ctx); },
            menu: { kind: "remote", name, commit: blank } }));
        }
      }
    }
    parts.push(header("stash", "Stashes", this.stashes.length, this.files.length ? () => openDialog({ type: "stash" }, ctx) : null));
    if (sec.stash) for (const st of this.stashes.filter((x) => keep(`${x.ref} ${x.subject}`))) {
      parts.push(row(`s-${st.ref}`, "stash", `${st.ref.replace("stash@", "")} ${st.subject.replace(/^(WIP on|On) /, "")}`, "", { onClick: (cx) => this.pick(st, cx),
        onDouble: () => openDialog({ type: "stashApply", ref: st.ref, hash: st.hash, short: st.hash.slice(0, 9) }, ctx),
        menu: { kind: "stash", commit: { hash: st.hash, ref: st.ref, subject: st.subject, parents: st.parents, stash: true } } }));
    }
    parts.push(header("tags", "Tags", this.tags.length));
    if (sec.tags) for (const name of this.tags.filter(keep).slice(0, 300)) parts.push(row(`t-${name}`, "tag", name, "", { onClick: (cx) => this.revealRef("tag", name, cx), menu: { kind: "tag", name, commit: blank } }));
    parts.push(header("wt", "Worktrees", this.worktrees.length, () => openDialog({ type: "worktreeAdd", suggest: `${this.root}-worktree` }, ctx)));
    if (sec.wt) for (const w of this.worktrees.filter((x) => keep(`${x.path} ${x.branch ?? ""}`))) {
      parts.push(row(`w-${w.path}`, "folder", w.path.split("/").pop(), w.branch ?? (w.detached ? "detached" : ""), { current: w.main,
        onDouble: () => run("tab.new", { folder: w.path }), menu: { kind: "worktree", path: w.path, main: w.main } }));
    }
    return v_flex().id("graph-sidebar").w(this.sideW()).flex_none().h_full().min_h(0).overflow_y_scrollbar().bg(t.background).py(4).children(parts);
  }

  // GitKraken's action bar.
  actionBar(t) {
    const ctx = this.ctx;
    if (!ctx) return div();
    const cur = this.localBranches.find((b) => b.head), remote = this.remoteNames.length > 0, dirty = this.files.length > 0;
    // On a narrow window the buttons shrink to icons (the name stays as the tooltip); counts like ↑2 stay.
    const compact = (this.rawWidth ?? 9999) < 900;
    const btn = (id, glyph, label, on, fn, short = null) => on ? this.iconButton(id, glyph, label, compact ? short : label, false, fn, t)
      : h_flex().id(id).h(24).px(6).gap(5).flex_none().items_center().text_size(11.5).text_color(t.dim).child(svg(icon(glyph)).size(13).flex_none()).when(!compact || Boolean(short), (e) => e.child(compact ? short : label));
    // GitKraken's split Pull: the main part pulls (fast-forward if possible), the arrow opens the other ways.
    const pullOn = Boolean(cur?.upstream), behind = cur?.behind ? `↓${cur.behind}` : null, pullTip = compact ? behind : `Pull${behind ? ` ${behind}` : ""}`;
    const pull = h_flex().h(24).flex_none().items_center().rounded(6).text_size(11.5)
      .child(pullOn
        ? this.iconButton("ab-pull", "fetch", "Pull (fast-forward if possible)", pullTip, false, () => perform({ type: "pull", upstream: cur.upstream, mode: "ffpossible" }, {}, ctx), t).rounded_r(0)
        : h_flex().id("ab-pull").h(24).px(6).gap(5).items_center().text_size(11.5).text_color(t.dim).child(svg(icon("fetch")).size(13).flex_none()).when(Boolean(pullTip), (e) => e.child(pullTip)))
      .child(div().id("ab-pull-menu").tooltip("More ways to pull").accessibility_label("More ways to pull").h(24).w(18).flex_none().flex().items_center().justify_center().rounded_r(6)
        .text_size(10).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => this.openMenu({ kind: "pullmenu", upstream: cur?.upstream ?? null })).child("▾"));
    return h_flex().w_full().gap(2).items_center()
      .child(pull)
      .child(btn("ab-push", "push", `Push${cur?.ahead ? ` ↑${cur.ahead}` : ""}`, remote && Boolean(this.current), () => openDialog({ type: "push", name: this.current }, ctx), cur?.ahead ? `↑${cur.ahead}` : null))
      .child(btn("ab-branch", "branch", "Branch", Boolean(this.head), () => openDialog({ type: "createBranch", hash: this.head, short: this.head.slice(0, 9) }, ctx)))
      .child(btn("ab-stash", "stash", "Stash", dirty, () => openDialog({ type: "stash" }, ctx)))
      .child(btn("ab-pop", "back", "Pop", Boolean(ctx.latestStash), () => openDialog({ type: "stashPop", ...ctx.latestStash }, ctx)))
      .child(btn("ab-commit", "commit", "Commit", dirty, () => openDialog({ type: "commit", staged: this.files.some((f) => f.staged) }, ctx)))
      .child(btn("ab-worktree", "folder", "Worktree", true, () => openDialog({ type: "worktreeAdd", suggest: `${this.root}-worktree` }, ctx)))
      .child(div().flex_1())
      .child(this.iconButton("ab-search", "search", "Search commits", compact ? null : "Search", false, () => this.openSearch(), t));
  }

  toolbar(t) {
    const segment = (id, text, on, action) => div().id(id).h(22).px(9).flex().items_center().rounded(5).text_size(11.5).cursor_pointer()
      .bg(on ? t.raised : t.background).text_color(on ? t.foreground : t.muted).when(on, (e) => e.border_1().border_color(t.border))
      .hover((s) => s.text_color(t.foreground)).on_click(action).child(text);
    return h_flex().h(34).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(h_flex().p(2).gap(2).rounded(7).bg(t.background).border_1().border_color(t.border)
        .child(segment("graph-all", "All branches", this.all, (_e, cx) => this.setScope(true, cx)))
        .child(segment("graph-current", "Current", !this.all, (_e, cx) => this.setScope(false, cx))))
      .child(h_flex().id("graph-remotes").h(24).px(6).gap(6).items_center().rounded(6).cursor_pointer().text_size(11.5).text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.setRemotes(cx))
        .child(div().size(13).rounded(3).border_1().border_color(this.remotes ? t.accent : t.input).when(this.remotes, (e) => e.bg(t.accent)).flex().items_center().justify_center()
          .when(this.remotes, (e) => e.child(svg(icon("check")).size(10).text_color(t.accent_foreground))))
        .child("Remotes"));
  }

  // Its own row under the scope toggles, so neither crowds the other.
  actionRow(t) {
    if (!this.ctx || (this.rawWidth ?? 0) < 520) return div();
    return h_flex().h(34).flex_none().px(10).gap(2).items_center().border_b(1).border_color(t.border).overflow_hidden().child(this.actionBar(t));
  }

  columns(t, width) {
    const head = (text, w) => div().when(w !== undefined, (e) => e.w(w).flex_none()).truncate().child(text);
    const titles = { date: "Date", author: "Author", hash: "Commit" };
    // Handles stand in for the rows' gaps, 1px wider each side.
    const handle = (key) => div().id(`graph-col-${key}`).w(LABEL.GAP + 2).mx(-1).h_full().flex_none().flex().justify_center().cursor_col_resize()
      .on_mouse_down("left", (e, cx) => this.startDrag(key, e, cx))
      .child(div().w(1).h_full().when(this.drag?.key === key, (e) => e.bg(t.accent)))
      .hover((s) => s.bg(t.border));
    return h_flex().h(24).flex_none().pr(10).items_center().overflow_hidden().border_b(1).border_color(t.border).text_size(11).text_color(t.dim)
      .child(head("Graph", width).pl(PAD)).child(handle("graph")).child(div().flex_1().min_w(0).truncate().child("Description"))
      .children(this.trailing().flatMap((k) => [handle(k), head(titles[k], this.cols[k]).when(k === "date", (e) => e.text_right())]));
  }

  list(t, mono) {
    const colors = laneColors(t), width = this.graphWidth(), count = this.commits.length + (this.hasMore ? 1 : 0);
    return div().flex_1().min_h(0).relative()
      .on_mouse_down("left", (e) => { this.press = { x: (e.local_position?.x ?? 0) / this.unit(), count: e.click_count }; })
      .child(v_virtual_list(this.listId, count, this.listRow(), (i) => this.commits[i]?.hash ?? "more",
        (range, cx) => {
          // Scrolling to the end loads the next page, as Git Graph does; the row also takes a click.
          if (range.end > this.commits.length && this.hasMore && !this.loading && this.moreAsked !== this.limit) {
            this.moreAsked = this.limit;
            cx.spawn(async (cx) => this.loadMore(cx));
          }
          return Array.from({ length: range.end - range.start }, (_x, k) => range.start + k).map((i) => i < this.commits.length
            ? this.row(i, t, colors, mono, width)
            : div().id("graph-more").h(this.rowH()).flex_none().px(14).flex().items_center().text_color(t.accent).hover((s) => s.bg(t.hover))
              .child(this.loading ? "Loading more commits…" : `Load ${PAGE} more commits`));
        })
        // Rows of a virtual list can't hold their own handlers: the list reports the row's key.
        .on_item_click((key, cx) => this.clicked(key, cx))
        .on_item_secondary_click((key, e, cx) => this.contextMenu(key, e, cx))
        .track_scroll(this.listScroll).size_full())
      .child(Scrollbar.vertical(this.listId).viewport_from_layout().absolute().inset_0());
  }

  detailsPane(t, mono, mode) {
    const commit = this.commits[this.index.get(this.selected)], d = this.details;
    if (!commit) return div();
    // The strip's top edge: drag to set its height, double-click for the automatic one.
    const frame = () => mode ? v_flex().h_full().min_h(0).when(mode === "files", (e) => e.w(this.filesW()).flex_none()).when(mode === "diff", (e) => e.flex_1().min_w(0))
      : v_flex().flex_none().h(this.detailHeight());
    const grip = mode ? div().h(0) : div().id("graph-details-grip").h(6).w_full().flex_none().border_t(1).border_color(t.border).cursor_row_resize()
      .on_mouse_down("left", (e, cx) => this.startDetailDrag(e, cx))
      .hover((s) => s.bg(t.accent));
    const top = h_flex().h(32).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border).text_size(11.5);
    const close = div().id("graph-details-close").px(6).py(1).rounded(4).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { this.selected = null; this.details = null; this.diff = null; cx.notify(); }).child("×");
    if (commit.uncommitted && mode !== "diff") return frame().child(grip).child(changesPane(this, t, mono));
    if (mode === "diff" && !this.diff) return frame().child(top.child(div().flex_1().text_color(t.dim).child("Pick a file on the right"))).child(div());
    if (mode !== "files" && this.diff) {
      const sbs = this.sbs !== false;
      const wrap = this.pv().wrap !== false, room = mode ? this.diffRoom() : (this.width ?? 800);
      const usable = room - STRIP_PAD; // the overview strip (the scrollbar) takes a little of the width
      const half = Math.floor((usable - 3) / 2);
      const hw = half;
      if (sbs && this.diff.rows && this._splitOf !== this.diff.rows) { this._splitOf = this.diff.rows; this._split = splitRows(this.diff.rows); } // once per diff, not per redraw
      const rows = this.diff.rows && (sbs ? this._split : this.diff.rows);
      const v = this.dv, inDiff = v.mode === "diff" && !v.overlay;
      return frame()
        .child(grip)
        .child(viewerHeader(this, t, mono,
          mode ? div().id("graph-diff-close").px(6).py(1).rounded(4).text_color(t.dim).cursor_pointer().tooltip("Close before / after")
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.closeDiff(cx)).child("\u00d7") : close,
          mode && !this.layout().show.list
            ? div().id("graph-diff-to-graph").px(6).py(1).rounded(4).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { const p = this.pv(); p.foldL = false; this.savePv(); cx.notify(); }).child("\u2039 Graph")
            : (!mode ? div().id("graph-diff-back").px(6).py(1).rounded(4).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { this.diff = null; cx.notify(); }).child("\u2190 Files") : null)))
        .child(viewerToolbar(this, t, { sbs, wrap, room }))
        .when(sbs && inDiff, (e) => e.child(h_flex().h(22).flex_none().border_b(1).border_color(t.border).text_size(11).text_color(t.dim)
          .child(div().w(hw).flex_none().px(12).truncate().text_color(t.ansi1).child("Before"))
          .child(div().w(1).h_full().flex_none().bg(t.border))
          .child(div().w(hw).flex_none().px(12).truncate().text_color(t.ansi2).child("After"))))
        .child(v.overlay === "blame" ? blameBody(this, t, mono, DIFF_ROW)
          : v.overlay === "history" ? historyBody(this, t, mono)
          : v.mode === "file" ? (this.dvData?.state === "ready" ? diffBody(this, t, mono, { rows: this.dvData.rows, sbs: false, wrap, room: usable, hw, rowH: DIFF_ROW, tag: "file" })
            : div().flex_1().p(14).text_size(12).text_color(t.dim).child(this.dvData?.state === "error" ? this.dvData.error : "Reading the file\u2026"))
          : rows ? diffBody(this, t, mono, { rows, sbs, wrap, room: usable, hw, rowH: DIFF_ROW })
          : div().flex_1().p(12).text_color(t.dim).child("Loading diff\u2026"));
    }
    // Full hash on top, then message, description in its own fixed-height box, who, and last the files.
    const title = commit.uncommitted ? "Uncommitted changes" : commit.hash;
    const pane = (content) => frame()
      .child(grip)
      .child(top.child(commit.uncommitted ? div().flex_1().min_w(0).truncate().text_color(t.muted).child(title) : this.shaBox(commit, t, mono))
        .when(!mode, (e) => e.child(close)))
      .child(content);
    if (d?.error) return pane(v_flex().flex_1().min_h(0).px(14).py(10).child(div().text_color(t.ansi1).child(d.error)));
    const meta = (k, v, color) => h_flex().gap(8).text_size(11.5).child(div().w(72).flex_none().text_color(t.dim).child(k)).child(div().flex_1().min_w(0).text_color(color ?? t.muted).child(v));
    const message = d?.message ?? "", co = [], rest = [];
    for (const line of message.split("\n").slice(1)) { const m = /^co-authored-by:\s*(.+)$/i.exec(line.trim()); if (m) co.push(m[1]); else rest.push(line); }
    const lines = commit.uncommitted ? "" : rest.join("\n").trim();
    // The description: a box of fixed height that scrolls inside; only its bottom edge drags it taller or shorter.
    // Click the message or description to edit it in place: Update Message rewrites the commit (an amend for the last one).
    const editing = this.edit?.hash === commit.hash, canEdit = Boolean(this.ctx) && !commit.stash && !commit.uncommitted && rewriteInfo(this.ctx, commit.hash).can;
    const startEdit = (_e, cx) => { if (canEdit && !this.edit) this.startEdit(commit, cx); };
    const ed = this.edit, edLen = ed ? ed.summary.value().length : 0;
    const editBox = !editing ? null : v_flex().gap(8)
      .child(v_flex().rounded(7).border_1().border_color(t.accent).bg(t.background)
        .child(h_flex().id("graph-edit-summary").h(40).px(10).items_center().gap(8).on_mouse_down("left", () => ed.summary.focus())
          .child(Input.new(ed.summary).flex_1().h(32).text_size(13).text_color(t.foreground))
          .child(div().flex_none().text_size(12).text_color(72 - edLen < 0 ? t.ansi1 : t.dim).child(String(72 - edLen))))
        .child(div().h(1).bg(t.border))
        .child(div().id("graph-edit-desc").on_mouse_down("left", () => ed.desc.focus()).child(Textarea.new(ed.desc).h(120).px(10).py(6).text_size(12).text_color(t.foreground))))
      .child(h_flex().gap(8)
        .child(div().id("graph-edit-save").flex_1().h(34).flex().items_center().justify_center().rounded(6).border_1().text_size(12.5).font_medium()
          .border_color(ed.summary.value().trim() ? t.ansi2 : t.border).bg(ed.summary.value().trim() ? t.ansi2 + "44" : t.ansi2 + "18").text_color(ed.summary.value().trim() ? t.foreground : t.dim)
          .when(Boolean(ed.summary.value().trim()), (x) => x.cursor_pointer().hover((s) => s.bg(t.ansi2 + "77")).on_click((_e, cx) => this.saveEdit(cx))).child(ed.busy ? "Working…" : "Update Message"))
        .child(div().id("graph-edit-cancel").flex_1().h(34).flex().items_center().justify_center().rounded(6).border_1().border_color(t.ansi1).bg(t.ansi1 + "33").text_color(t.foreground)
          .text_size(12.5).font_medium().cursor_pointer().hover((s) => s.bg(t.ansi1 + "66")).on_click((_e, cx) => { this.edit = null; cx.notify(); }).child("Cancel Amend")));
    const descH = Math.round(Math.max(40, Math.min(400, this.pv().descH || 96, (this.height ?? 700) * 0.3))); // never more than 30% of the pane's height
    const desc = v_flex().flex_none().child(div().id("graph-desc").h(descH).overflow_y_scrollbar().when(canEdit, (x) => x.cursor_text().on_mouse_down("left", startEdit)).px(8).py(6).rounded(5).bg(t.raised).border_1().border_color(t.border)
        .text_size(11.5).text_color(t.muted).child(v_flex().children(lines.split("\n").map((line) => div().child(line || " ")))))
      .child(div().id("graph-desc-grip").h(6).w_full().cursor_row_resize().hover((s) => s.bg(t.accent))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); if (e.click_count >= 2) { this.pv().descH = 0; this.savePv(); cx.notify(); return; } this.drag = { axis: "d", y: e.position.y, from: descH }; }));
    const info = commit.uncommitted ? null : v_flex().id("graph-info").flex_none().px(14).pt(10).pb(4).gap(5)
      .when(this.cmp === commit.hash, (e) => e.child(div().text_size(11).text_color(t.accent).child("Compared with the working directory: Before is this commit, After is what is on disk now")))
      .when(!editing, (e) => e.child(div().id("graph-subject").font_semibold().min_w(0).when(canEdit, (x) => x.cursor_text().on_mouse_down("left", startEdit)).child(commit.subject)))
      .when(!editing && Boolean(lines), (e) => e.child(desc))
      .when(editing, (e) => e.child(editBox))
      .child(meta("Author", `${commit.author}${commit.email ? ` <${commit.email}>` : ""}`))
      .when(co.length > 0, (e) => e.child(meta("Co-authored", v_flex().children(co.map((c) => div().child(c))))))
      .when(Boolean(d?.committer && d.committer !== d.author), (e) => e.child(meta("Committer", d.committer)))
      .child(meta("Date", `${stamp(commit.time)} · ${ago(commit.time)}`))
      .child(meta("Parents", commit.parents.map((p) => p.slice(0, 9)).join(", ") || "none"));
    const list = v_flex().id("graph-details").flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(8);
    if (!d) return pane(v_flex().flex_1().min_h(0).child(info ?? div()).child(list.child(div().px(6).pt(8).text_size(11.5).text_color(t.dim).child(commit.uncommitted ? "Loading…" : "Loading files…"))));
    const add = d.files.reduce((n, f) => n + f.add, 0), del = d.files.reduce((n, f) => n + f.del, 0);
    return pane(v_flex().flex_1().min_h(0).child(info ?? div())
      .child(h_flex().flex_none().px(14).pt(6).pb(4).gap(8).items_center().text_size(11.5).border_t(1).border_color(t.border)
        .child(div().text_color(t.muted).child(count(d.files.length + d.more, "file")))
        .when(add > 0 || del > 0, (e) => e.child(div().text_color(t.ansi2).child(`+${add}`)).child(div().text_color(t.ansi1).child(`\u2212${del}`))))
      .child(list.children(d.files.map((f, i) => {
        const parts = f.path.split("/"), name = parts.pop();
        const sc = f.status === "A" ? t.ansi2 : f.status === "D" || f.status === "U" ? t.ansi1 : t.blocked;
        return h_flex().id(`gf-${i}`).h(24).flex_none().px(6).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .when(this.diff?.path === f.path, (e) => e.bg(t.selected))
          .on_click((_e, cx) => this.openDiff(commit, f, cx))
          .child(div().w(12).flex_none().text_size(11).text_color(sc).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
          .when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`\u2212${f.del}`)));
      }))
        .when(d.more > 0, (e) => e.child(div().text_size(11).text_color(t.dim).child(`and ${d.more} more`)))));
  }

  // The thin strip beside a column: an arrow to fold or expand it, and while it is open a handle to drag its width.
  splitter(side, t) {
    const p = this.pv(), key = { left: "foldL", right: "foldR", side: "foldS" }[side], folded = Boolean(p[key]);
    const glyph = side !== "right" ? (folded ? "\u203a" : "\u2039") : (folded ? "\u2039" : "\u203a");
    return v_flex().id(`graph-split-${side}`).w(14).flex_none().h_full().bg(t.raised).border_color(t.border)
      .when(side !== "right", (e) => e.border_r(1)).when(side === "right", (e) => e.border_l(1))
      .child(div().id(`graph-fold-${side}`).h(24).flex_none().flex().items_center().justify_center().text_color(t.muted).cursor_pointer().tooltip(folded ? "Show" : "Hide")
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { p[key] = !folded; this.savePv(); cx.notify(); })
        .child(glyph))
      .child(div().id(`graph-grip-${side}`).flex_1().w_full().when(!folded, (e) => e.cursor_col_resize().hover((s) => s.bg(t.accent)))
        .on_mouse_down("left", (e, cx) => {
          if (folded) return;
          cx.stop_propagation();
          if (e.click_count >= 2) { p[side] = 0; this.savePv(); cx.notify(); return; }
          this.drag = { axis: "p", side, x: e.position.x, from: side === "left" ? this.listW() : side === "right" ? this.filesW() : this.sideW() };
        }));
  }

  sideRow(r, t, hw, wrap, hx = 0, Wc = 0) {
    if (r.whole) return this.diffRow(r.whole, t, wrap);
    // Not wrapping: each half clips its own text and shows it shifted by the shared offset hx,
    // so both sides scroll together whichever one is moved.
    const half = (c, color) => h_flex().w(hw).flex_none().min_w(0).gap(10).overflow_hidden().when(!wrap, (e) => e.h_full())
      .when(Boolean(c) && c.kind !== " ", (e) => e.bg(color + "40"))
      .when(!c, (e) => e.bg(t.raised))
      .child(div().w(34).flex_none().text_right().text_color(t.dim).child(c ? String(c.number) : ""))
      .child(wrap ? div().flex_1().min_w(0).child(c ? c.text : " ")
        : div().flex_1().min_w(0).overflow_hidden().child(div().w(Wc).ml(-hx).whitespace_nowrap().child(c ? c.text : " ")));
    return h_flex().w_full().flex_none().when(wrap, (e) => e.min_h(DIFF_ROW)).when(!wrap, (e) => e.h(DIFF_ROW)).child(half(r.left, t.ansi1))
      .child(div().w(1).flex_none().bg(t.border)).child(half(r.right, t.ansi2));
  }

  diffRow({ kind, number, text }, t, wrap) {
    if (kind === "@") return div().w_full().px(12).flex_none().when(wrap, (e) => e.min_h(DIFF_ROW)).when(!wrap, (e) => e.h(DIFF_ROW).truncate()).bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().flex_none().when(wrap, (e) => e.min_h(DIFF_ROW)).when(!wrap, (e) => e.h(DIFF_ROW)).gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "40")).when(kind === "-", (e) => e.bg(t.ansi1 + "40"))
      .child(div().w(34).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).when(!wrap, (e) => e.whitespace_nowrap()).child(text));
  }

  empty(t) {
    const s = this.state, where = tilde(this.cwd, this.on);
    const [glyph, title, body] = s === "nofolder" ? ["folder", "No folder", "Focus a terminal to see the history of the repository it's in."]
      : s === "norepo" && this.skipped ? ["folder", "Not a git repository", `${where ?? "This folder"} isn't a repository, and is too big to search for them. Focus a terminal in a repository, or in a folder that holds some.`]
      : s === "norepo" ? ["folder", "Not a git repository", `${where ?? "This folder"} isn't inside a git repository, and holds none within ${count(depthSetting(), "level")}. Focus a terminal in one, or search deeper in settings.`]
      : s === "empty" ? ["commit", "No commits yet", "Make the first commit and it shows up here."]
      : s === "error" ? ["graph", "Can't read the history", this.error]
      : ["graph", "Loading history…", ""];
    return v_flex().flex_1().min_h(0).items_center().justify_center().gap(10).px(28).pb(40)
      .child(div().size(46).rounded(12).bg(t.raised).border_1().border_color(t.border).flex().items_center().justify_center()
        .child(svg(icon(glyph)).size(22).text_color(s === "error" ? t.ansi1 : t.muted)))
      .child(div().text_size(14).font_semibold().text_color(t.foreground).child(title))
      .when(Boolean(body), (e) => e.child(div().max_w(280).text_center().text_size(12).text_color(t.muted).child(body)));
  }

  render(cx) {
    if (this.key() !== this.context) this.refresh(cx);
    const changed = shared("git-graph.changed");
    const savedCols = shared("git-graph.columns"), seen = JSON.stringify(savedCols ?? null);
    if (!this.drag && seen !== this.seenCols) { this.seenCols = seen; this.cols = withDefaults(savedCols); }
    const savedDetail = Number(shared("git-graph.details")) || 0;
    if (!this.drag && savedDetail !== this.seenDetail) { this.seenDetail = savedDetail; this.detail = savedDetail; }
    const reveal = shared("git-graph.reveal");
    const cmpReq = shared("git-graph.compare");
    const editReq = shared("git-graph.editMsg");
    if (editReq?.at !== this.seenEditReq) { this.seenEditReq = editReq?.at; if (editReq?.root === this.root && editReq?.hash) { this.pendingReveal = editReq.hash; this.revealBase = null; this.editWanted = editReq.hash; } }
    if (this.editWanted && this.selected === this.editWanted && this.details?.message !== undefined && !this.editQueued) {
      this.editQueued = true;
      cx.timer.after(40, (cx) => { this.editQueued = false; const h = this.editWanted; this.editWanted = null; const c = this.commits[this.index.get(h)]; if (c && !this.edit) this.startEdit(c, cx); });
    }
    if (cmpReq?.at !== this.seenCompare) { this.seenCompare = cmpReq?.at; if (cmpReq?.root === this.root && cmpReq?.hash) { this.pendingReveal = cmpReq.hash; this.cmpNext = cmpReq.hash; this.revealBase = null; } }
    if (reveal?.at !== this.seenReveal) { this.seenReveal = reveal?.at; if (reveal?.root === this.root && reveal?.hash) { this.pendingReveal = reveal.hash; this.revealBase = null; } }
    // Showing a search hit starts work (selecting, loading): never inside a render, so it runs a beat later.
    if (this.pendingReveal && this.state === "ready" && !this.revealQueued) {
      this.revealQueued = true;
      cx.timer.after(40, (cx) => { this.revealQueued = false; if (this.pendingReveal) this.tryReveal(cx); });
    }
    const rv = shared("git-graph.remoteView") ?? {}, rvKey = JSON.stringify(rv);
    if (rvKey !== this.seenRV) { const first = this.seenRV === undefined; this.seenRV = rvKey; setView(rv); if (!first) this.refresh(cx); }
    const fetched = shared("git-graph.fetched");
    if (fetched?.at !== this.seenFetched) { this.seenFetched = fetched?.at; if (fetched?.root) this.fetchErrors.delete(fetched.root); }
    // After an action (here, or from a Manygit row's menu) the graph or the list reads again.
    if (changed !== this.seenChange) { this.seenChange = changed; if (this.root || this.state === "workspace") this.refresh(cx); }
    // New settings: a depth searches again, tags read every row again.
    const setting = `${depthSetting()} ${tagsShown()}`;
    if (setting !== this.seenSetting) { const first = this.seenSetting === undefined; this.seenSetting = setting; if (!first && !this.opened) this.refresh(cx); }
    this.fit();
    const t = theme(), mono = settings().font_family ?? "JetBrains Mono", ready = this.state === "ready";
    return v_flex().id("git-graph").size_full().min_h(0).rounded(paneFrame(layout())?.radius ?? 0).overflow_hidden().bg(t.background).border_1().border_color(t.border)
      .text_color(t.foreground).text_size(12.5).track_focus(this.handle)
      .on_mouse_move((e, cx) => this.moveDrag(e, cx))
      .on_mouse_up("left", (_e, cx) => this.endDrag(cx))
      .on_hover((hovered, cx) => { if (!hovered) this.endDrag(cx); })
      .on_key_down((e, cx) => {
        if (e.key === "c" && (e.modifiers.platform || e.modifiers.control) && this.sel && !isEmpty(this.sel)) {
          const text = selectionText(this); if (text) { cx.write_to_clipboard(text); notify({ title: "Copied", body: `${text.length} characters`, level: "success", timeout: 1500 }); cx.stop_propagation(); return; }
        }
        if (e.key === "escape" && this.sel) { this.sel = null; cx.stop_propagation(); cx.notify(); return; }
        if (e.key !== "escape" || !(this.selected || this.opened)) return;
        // Esc closes the dropdown, a diff, then the details, then goes back to the Manygit list.
        if (this.picking) this.picking = false; else if (this.diff) this.diff = null; else if (this.selected) { this.selected = null; this.details = null; this.onDeselect(); } else this.back(cx);
        cx.stop_propagation(); cx.notify();
      })
      .on_size_change((size, cx) => {
        const width = size.width / this.unit(), wide = width >= 600, moved = Math.floor(width) !== Math.floor(this.rawWidth ?? -1);
        this.rawWidth = width; this.fit();
        const graphMax = Math.max(60, Math.round(this.listW() * 0.4));
        if (moved) { this.wide = this.isWide(); cx.notify(); }
        // The details strip fills what the history leaves, so it needs the pane's height too.
        const height = size.height / this.unit(), resized = height !== this.height && Boolean(this.selected);
        this.height = height;
        if (wide !== this.wide || graphMax !== this.graphMax || resized) { this.wide = wide; this.graphMax = graphMax; cx.notify(); }
      })
      .child(this.header(t))
      .when(this.state === "workspace", (e) => e.child(this.workspaceList(t)))
      .when(Boolean(this.picking && this.workspace && this.opened), (e) => e.child(this.picker(t)))
      .when(ready, (e) => { const L = this.layout(); return e.child(this.toolbar(t)).child(this.actionRow(t))
        .child(h_flex().flex_1().min_h(0).w_full()
          .when(L.show.side, (el) => el.child(this.sidebar(t, mono)))
          .child(this.splitter("side", t))
          .when(L.show.list, (el) => el.child(v_flex().w(L.w.list).flex_none().h_full().min_h(0).child(this.columns(t, this.graphWidth())).child(this.list(t, mono))))
          .child(this.splitter("left", t))
          .when(L.present.diff, (el) => el.child(this.detailsPane(t, mono, "diff")))
          .when(L.present.files, (el) => el.child(this.splitter("right", t)))
          .when(L.show.files, (el) => el.child(this.detailsPane(t, mono, "files")))); })
      .when(!ready && this.state !== "workspace", (e) => e.child(this.empty(t)));
  }
}
