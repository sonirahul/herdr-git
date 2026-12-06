// Git for the graph, with no herdr imports so node can test it: reading the
// history, the labels on each row and where they sit, and the actions behind
// the menus. Commands are argv arrays, never a shell line.

// Reads write nothing under .git (no index refresh or lock, no fsmonitor
// cookie), so the folder watch never wakes for the panel's own reads.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
export const STATUS = ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"];
export const UNCOMMITTED = "*";
// Git's pretty fields are NUL-free strings; -z terminates each seven-field record.
const FORMAT = "%H%x00%P%x00%an%x00%ae%x00%at%x00%D%x00%s";
const objectId = (s) => typeof s === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);
const refName = (s) => typeof s === "string" && s.length > 0 && !/^[-/]/.test(s)
  && !/[\x00-\x20\x7f~^:?*\[\\]/.test(s) && !s.includes("..") && !s.includes("@{")
  && s !== "@" && !s.endsWith(".") && s.split("/").every((p) => p && !p.startsWith(".") && !p.endsWith(".lock"));

function checkCommit(commit) {
  if (!objectId(commit?.hash) || !Array.isArray(commit.parents) || !commit.parents.every(objectId)) {
    throw new Error("Invalid commit identity");
  }
}

export function logArgs({ all, remotes, limit, hide = [], solo = null, hideRefs = [], soloRef = null }) {
  // All branches walks local branches, tags, remote branches (with Remotes) and HEAD, as other Git tools do.
  // Not `--all`: it also walks the private refs of other tools, such as the per-turn checkpoints of
  // T3 Code (refs/t3/checkpoints/*), which have no label and show up as orphan commits.
  // `--ignore-missing` keeps a repository with no commits (no HEAD yet) an empty log.
  // The view: a remote or a single branch can be hidden (left out), or one remote / one ref soloed (only its history).
  // `--exclude` takes a pattern without the refs/<kind>/ part, for the --branches / --tags / --remotes that follows it.
  const okRef = (r) => typeof r === "string" && r.startsWith("refs/") && refName(r.replace(/^refs\//, ""));
  const under = (kind) => hideRefs.filter((r) => okRef(r) && r.startsWith(`refs/${kind}/`)).map((r) => `--exclude=${r.slice(kind.length + 6)}`);
  const hiddenRemotes = hide.filter((r) => refName(r)).map((r) => `--exclude=${r}/*`);
  const soloed = okRef(soloRef) ? soloRef : null;
  const scope = soloed ? [soloed, "--ignore-missing"]
    : solo && refName(solo) ? [`--remotes=${solo}`, "--ignore-missing", "HEAD"]
    : all ? [...under("heads"), "--branches", ...under("tags"), "--tags", ...(remotes ? [...under("remotes"), ...hiddenRemotes, "--remotes"] : []), "--ignore-missing", "HEAD"] : ["HEAD"];
  // Labels follow the same view: hidden names are not drawn, a soloed ref's are the only ones (with HEAD).
  const decor = soloed ? ["--decorate-refs=HEAD", `--decorate-refs=${soloed}`]
    : solo && refName(solo) ? ["--decorate-refs=HEAD", "--decorate-refs=refs/heads/*", "--decorate-refs=refs/tags/*", `--decorate-refs=refs/remotes/${solo}/*`]
    : [...hide.filter((r) => refName(r)).map((r) => `--decorate-refs-exclude=refs/remotes/${r}/*`), ...hideRefs.filter(okRef).map((r) => `--decorate-refs-exclude=${r}`)];
  return ["log", "-z", ...scope, ...decor, "--date-order", "--decorate=full", `-n${limit}`, `--format=${FORMAT}`];
}

// `git stash list`: six NUL-separated fields a stash (hash, parents, time, stash@{n}, author, subject). A stash
// is a leaf on its base commit: only the first parent (the commit it was made on) is kept.
export const STASH_LIST = ["stash", "list", "-z", "--format=%H%x00%P%x00%at%x00%gd%x00%an%x00%gs"];
export function parseStash(text) {
  if (!text) return [];
  const f = text.split("\0");
  if (f[f.length - 1] === "") f.pop();
  if (f.length % 6 !== 0) return [];
  const out = [];
  for (let i = 0; i < f.length; i += 6) {
    const [hash, parents, time, ref, author, subject] = f.slice(i, i + 6), base = parents.split(" ")[0];
    if (!objectId(hash) || !objectId(base) || !/^stash@\{\d+\}$/.test(ref) || !/^\d+$/.test(time)) continue;
    out.push({ hash, parents: [base], author, email: "", time: Number(time), refs: [{ kind: "stash", name: ref }], subject, head: false, stash: true, ref, dashed: true });
  }
  return out;
}

// Each stash sits just above the commit it was made on, newest stash first.
export function withStashes(commits, stashes) {
  if (!stashes?.length) return commits;
  const by = new Map();
  for (const s of stashes) { const k = s.parents[0]; if (!by.has(k)) by.set(k, []); by.get(k).push(s); }
  return commits.flatMap((c) => [...(by.get(c.hash) ?? []), c]);
}

// The sidebar's lists: local branches with their upstream and how far apart they are, the other refs, and worktrees.
export const LOCAL_REFS = ["for-each-ref", "--format=%(refname:short)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)", "refs/heads"];
export const OTHER_REFS = ["for-each-ref", "--format=%(refname)", "refs/remotes", "refs/tags"];
export const WORKTREES = ["worktree", "list", "--porcelain"];
export function parseLocal(text) {
  return (text ?? "").split("\n").filter(Boolean).map((line) => {
    const [name, upstream, track, head] = line.split("\0");
    return { name, upstream: upstream || null, ahead: Number(/ahead (\d+)/.exec(track ?? "")?.[1] ?? 0), behind: Number(/behind (\d+)/.exec(track ?? "")?.[1] ?? 0),
      gone: /gone/.test(track ?? ""), head: head === "*" };
  }).filter((b) => b.name);
}
export function parseOtherRefs(text) {
  const remotes = [], tags = [];
  for (const r of (text ?? "").split("\n").filter(Boolean)) {
    if (r.startsWith("refs/remotes/") && !r.endsWith("/HEAD")) remotes.push(r.slice(13));
    else if (r.startsWith("refs/tags/")) tags.push(r.slice(10));
  }
  return { remotes, tags: tags.reverse() };
}
export function parseWorktrees(text) {
  return (text ?? "").split("\n\n").map((block) => {
    const w = { path: "", branch: null, head: null, detached: false, bare: false, locked: false };
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) w.path = line.slice(9);
      else if (line.startsWith("HEAD ")) w.head = line.slice(5);
      else if (line.startsWith("branch ")) w.branch = line.slice(7).replace(/^refs\/heads\//, "");
      else if (line === "detached") w.detached = true;
      else if (line === "bare") w.bare = true;
      else if (line.startsWith("locked")) w.locked = true;
    }
    return w;
  }).filter((w) => w.path).map((w, i) => ({ ...w, main: i === 0 }));
}

export function parseRefs(text) {
  const refs = [];
  for (let name of text ? text.split(", ") : []) {
    const head = name.startsWith("HEAD -> ");
    if (head) name = name.slice(8);
    if (name === "HEAD") refs.push({ kind: "detached", name: "HEAD" });
    else if (name.startsWith("refs/heads/") && refName(name.slice(11))) refs.push({ kind: "branch", name: name.slice(11), head });
    else if (name.startsWith("tag: refs/tags/") && refName(name.slice(15))) refs.push({ kind: "tag", name: name.slice(15) });
    else if (name.startsWith("refs/remotes/") && !name.endsWith("/HEAD") && refName(name.slice(13))) refs.push({ kind: "remote", name: name.slice(13) });
  }
  return refs;
}

export function parseLog(text) {
  if (!text) return [];
  const fields = text.split("\0");
  if (fields.pop() !== "" || fields.length % 7 !== 0) throw new Error("Invalid history framing");
  const commits = [];
  for (let i = 0; i < fields.length; i += 7) {
    const [hash, parents, author, email, time, refs, subject] = fields.slice(i, i + 7);
    const parsed = parseRefs(refs);
    const commit = { hash, parents: parents ? parents.split(" ") : [], author, email, time: Number(time), refs: parsed, subject,
      head: parsed.some((r) => r.head || r.kind === "detached") };
    checkCommit(commit);
    if (!/^\d+$/.test(time) || !Number.isSafeInteger(commit.time)) throw new Error("Invalid commit time");
    commits.push(commit);
  }
  return commits;
}

// `git status --porcelain=v1 -z --no-renames`: one NUL-terminated "XY path" per file.
export function parseStatus(text) {
  return text.split("\0").filter(Boolean).map((entry) => {
    const xy = entry.slice(0, 2), path = entry.slice(3);
    const status = xy === "??" ? "A" : xy.includes("U") || xy === "AA" || xy === "DD" ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M";
    // staged: the index differs from HEAD (conflicts aren't staged changes).
    return { path, status, untracked: xy === "??", staged: status !== "U" && xy[0] !== " " && xy[0] !== "?", x: xy[0], y: xy[1] };
  });
}

const letter = (c) => (c === "A" || c === "?" ? "A" : c === "D" ? "D" : c === "U" ? "U" : "M");

// The two lists, from git status: a file with changes in the index AND in the tree is in both.
export function changeLists(files) {
  const unstaged = [], staged = [];
  for (const f of files ?? []) {
    if (f.untracked) unstaged.push({ path: f.path, status: "A", untracked: true });
    else {
      if (f.x && f.x !== " " && f.x !== "?" && f.status !== "U") staged.push({ path: f.path, status: letter(f.x) });
      if (f.y && f.y !== " ") unstaged.push({ path: f.path, status: letter(f.y) });
      else if (f.status === "U") unstaged.push({ path: f.path, status: "U" });
    }
  }
  return { unstaged, staged };
}


// The working tree's changes as the newest row, drawn dashed to HEAD.
export function withUncommitted(commits, changes, head) {
  if (!changes) return commits;
  return [{ hash: UNCOMMITTED, parents: head ? [head] : [], uncommitted: true, dashed: true, refs: [], head: false,
    subject: `Uncommitted changes (${changes})`, author: "", email: "", time: null }, ...commits];
}

// Labels are drawn at these exact widths (monospace text, fixed padding and
// icon), so a press can be matched to the label under it: a virtual list's
// rows can't hold their own handlers.
export const LABEL = { CHAR: 6.6, PAD: 5, ICON: 13, GAP: 6, MAX: 22, FONT: 11 };
const fit = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const partWidth = (part) => Math.ceil(LABEL.PAD * 2 + (part.icon ? LABEL.ICON : 0) + part.text.length * LABEL.CHAR) + 1;

export function labelsOf(commit, remotesShown = true) {
  const labels = [], remotes = remotesShown ? commit.refs.filter((r) => r.kind === "remote") : [], paired = new Set();
  for (const ref of commit.refs) {
    if (ref.kind === "detached") labels.push({ kind: "head", head: true, parts: [{ kind: "head", name: "HEAD", text: "HEAD" }] });
    if (ref.kind !== "branch") continue;
    // A remote branch with the same name rides on its local branch's label, as in Git Graph.
    const parts = [{ kind: "branch", name: ref.name, text: fit(ref.name, LABEL.MAX), icon: true, head: ref.head }];
    for (const remote of remotes) {
      const slash = remote.name.indexOf("/");
      if (remote.name.slice(slash + 1) !== ref.name || paired.has(remote.name)) continue;
      paired.add(remote.name);
      parts.push({ kind: "remote", name: remote.name, text: fit(remote.name.slice(0, slash), 12) });
    }
    labels.push({ kind: "branch", head: ref.head, parts });
  }
  for (const remote of remotes) if (!paired.has(remote.name)) labels.push({ kind: "remote", parts: [{ kind: "remote", name: remote.name, text: fit(remote.name, LABEL.MAX), icon: true }] });
  for (const ref of commit.refs) if (ref.kind === "stash") labels.push({ kind: "stash", parts: [{ kind: "stash", name: ref.name, text: ref.name, icon: true }] });
  for (const ref of commit.refs) if (ref.kind === "tag") labels.push({ kind: "tag", parts: [{ kind: "tag", name: ref.name, text: fit(ref.name, LABEL.MAX), icon: true }] });
  // What's checked out comes first.
  labels.sort((a, b) => Number(Boolean(b.head)) - Number(Boolean(a.head)));
  for (const label of labels) {
    for (const part of label.parts) part.width = partWidth(part);
    label.width = label.parts.reduce((n, p) => n + p.width, 2); // + a 1 px border each side
  }
  return labels;
}

// The label part at `x` in a row whose labels start after a `start`-wide graph
// and are cut off at `limit` (the description column's right edge).
export function hitLabel(labels, x, start, limit = Infinity) {
  if (x >= limit) return null;
  let left = start;
  for (const label of labels ?? []) {
    left += LABEL.GAP;
    if (x >= left && x < left + label.width) {
      let at = left + 1;
      for (const part of label.parts) {
        if (x < at + part.width) return { label, part };
        at += part.width;
      }
      return { label, part: label.parts[label.parts.length - 1] };
    }
    left += label.width;
  }
  return null;
}

const shortHash = (hash) => hash.slice(0, 9);
const currentName = (ctx) => ctx.current ?? "HEAD";
const section = (...items) => items.filter(Boolean);
const item = (label, icon, action) => ({ label, icon, action });

// Where a commit or branch lives on the remote's website (GitHub's paths, with GitLab's and Bitbucket's own).
const commitLink = (web, hash) => (/gitlab/.test(web) ? `${web}/-/commit/${hash}` : /bitbucket/.test(web) ? `${web}/commits/${hash}` : `${web}/commit/${hash}`);
const prLink = (web, branch) => (/gitlab/.test(web) ? `${web}/-/merge_requests/new?merge_request[source_branch]=${branch}`
  : /bitbucket/.test(web) ? `${web}/pull-requests/new?source=${branch}` : `${web}/compare/${branch}?expand=1`);
// Hide / Pin to Left / Solo for one branch (a full ref name), with the view the graph is in now.
const viewItems = (ref, ctx) => {
  const v = ctx.view ?? {};
  return section(item((v.hideRefs ?? []).includes(ref) ? "Show" : "Hide", "check", { type: "remoteView", op: "hideRef", ref }),
    item((v.pins ?? []).includes(ref) ? "Unpin from Left" : "Pin to Left", "graph", { type: "remoteView", op: "pin", ref }),
    item(v.soloRef === ref ? "Show everything again" : "Solo", "graph", { type: "remoteView", op: "soloRef", ref }));
};
const branchLink = (web, name) => (/gitlab/.test(web) ? `${web}/-/tree/${name}` : /bitbucket/.test(web) ? `${web}/branch/${name}` : `${web}/tree/${name}`);

// The sections GitKraken shows for any commit: what can be done at it, and (on the current branch's own history,
// when it holds no merges) the edits that rewrite it.
function commitSections(c, cur, ctx) {
  const hash = c.hash, short = shortHash(hash), here = hash === ctx.head, merge = c.parents.length > 1;
  const chain = ctx.chain ?? [], at = chain.findIndex((x) => x.h === hash);
  const clean = at >= 0 && chain.slice(0, at + 1).every((x) => x.n === 1);
  const older = at >= 0 ? chain[at + 1] : null;
  return {
    checkout: section(!here && item("Checkout this commit", "commit", { type: "checkoutCommit", hash, short })),
    worktree: section(item("Create worktree from this commit", "folder", { type: "worktreeAdd", from: hash, short, suggest: `${ctx.root}-${short}` })),
    make: section(item("Create branch here", "plus", { type: "createBranch", hash, short }),
      !here && item("Cherry pick commit", "cherry", { type: "cherryPick", hash, short, merge }),
      !here && item(`Rebase ${cur} onto this commit`, "rebase", { type: "rebase", ref: hash, what: `commit ${short}` }),
      item(`Reset ${cur} to this commit…`, "reset", { type: "reset", hash, short }),
      item("Revert commit", "revert", { type: "revert", hash, short, merge })),
    edit: section((here || clean) && at >= 0 && item("Edit commit message…", "rename", { type: "editMessage", hash, short, subject: c.subject }),
      clean && item("Drop commit…", "trash", { type: "dropCommit", hash, short }),
      clean && at > 0 && item(`Interactive Rebase ${at} ${at === 1 ? "child" : "children"} of ${short}`, "rebase", { type: "interactiveRebase", base: hash, short, count: at }),
      clean && at > 0 && item("Move commit up", "back", { type: "swapCommits", older: hash, short }),
      clean && older && older.n === 1 && item("Move commit down", "back", { type: "swapCommits", older: older.h, short })),
    links: [ctx.web && item(`Copy link to this commit on remote: ${ctx.webRemote}`, "cloud", { type: "copy", text: commitLink(ctx.web, hash) }),
      item("Create patch from commit", "copy", { type: "copyPatch", hash }),
      item("Share commit as Cloud Patch…", "cloud", { type: "cloudPatch", hash, short })].filter(Boolean),
    compare: section(item("Compare commit against working directory", "revert", { type: "compareWorking", hash })),
    tag: section(item("Create tag here", "tag", { type: "addTag", hash, short }), item("Create annotated tag here", "tag", { type: "addTag", hash, short, annotated: true })),
  };
}

// The right-click menu for a commit, a label part or the uncommitted row:
// Git Graph's menus, minus what needs VS Code. Sections are separated.
// Can this commit's message / place be rewritten? Only the last commit, or one on the checked-out branch's own
// line with no merge commit above it.
export function rewriteInfo(ctx, hash) {
  const chain = ctx?.chain ?? [], at = chain.findIndex((x) => x.h === hash), here = hash === ctx?.head;
  const clean = at >= 0 && chain.slice(0, at + 1).every((x) => x.n === 1);
  return { at, here, clean, can: at >= 0 && (here || clean) };
}

export function menuFor(target, ctx) {
  if (target.kind === "repo") return repoMenu(target, ctx);
  const cur = currentName(ctx), c = target.commit;
  let sections;
  if (target.kind === "uncommitted") {
    sections = [
      section(item("Commit…", "commit", { type: "commit", staged: Boolean(target.staged) })),
      section(item("Stash uncommitted changes…", "stash", { type: "stash" }),
        ctx.latestStash && item(`Pop latest stash (${ctx.latestStash.ref})…`, "stash", { type: "stashPop", ...ctx.latestStash })),
      section(item("Reset uncommitted changes…", "reset", { type: "resetUncommitted" })),
      section(item("Show in Changes panel", "mods/changes/changes.svg", { type: "showChanges" })),
    ];
  } else if (target.kind === "selection") {
    sections = [section(item("Copy", "copy", { type: "copy", text: target.text }),
      item("Ask AI\u2026", "sparkles", { type: "askAI", info: target.info, lines: target.lines }))];
  } else if (target.kind === "ufile" || target.kind === "ufolder") {
    const dir = target.kind === "ufolder", staged = target.section === "staged", p = target.paths, label = dir ? "folder" : "file";
    const ignore = dir ? `${target.path}/` : target.path;
    sections = [
      section(item(staged ? `Unstage ${label}` : `Stage ${label}`, staged ? "back" : "plus", { type: staged ? "unstage" : "stage", paths: p }),
        item(dir ? "Discard all changes in folder…" : "Discard changes…", "trash", { type: "discard", paths: p, untracked: target.untracked ?? [], label: dir ? `everything in ${target.path}/` : target.path }),
        item(dir ? `Ignore all files in '${ignore}'` : `Ignore '${ignore}'`, "check", { type: "ignorePath", pattern: ignore }),
        item(dir ? "Stash folder…" : "Stash file…", "stash", { type: "stash", paths: p }),
        item(dir ? "Create Patch from changes in directory" : "Create patch from file changes", "copy", { type: "copyDiff", paths: p, section: target.section })),
      section(item(dir ? "Open folder" : "Open file", "folder", { type: "openPath", path: `${ctx.root}/${target.path}` }),
        dir && item("Create a file in this folder…", "plus", { type: "createFile", dir: target.path }),
        item(`Copy ${label} path`, "copy", { type: "copy", text: target.path })),
    ];
  } else if (target.kind === "remoteRepo") {
    const r = target.remote, web = target.web, cur2 = target.current;
    const host = web ? new RegExp("^https?://([^/]+)").exec(web)?.[1] ?? "" : "";
    const hostName = { "github.com": "GitHub.com", "gitlab.com": "GitLab.com", "bitbucket.org": "Bitbucket.org" }[host] ?? host;
    const pr = !web || !cur2 ? null : /gitlab/.test(web) ? `${web}/-/merge_requests/new?merge_request[source_branch]=${cur2}`
      : /bitbucket/.test(web) ? `${web}/pull-requests/new?source=${cur2}` : `${web}/compare/${cur2}?expand=1`;
    sections = [
      section(item(`Fetch ${r}`, "fetch", { type: "fetchRemote", remote: r })),
      section(item(`Edit ${r}…`, "rename", { type: "editRemote", remote: r, url: target.url ?? "" }), item(`Remove ${r}…`, "trash", { type: "removeRemote", remote: r })),
      section(pr && item(`Start a pull request to ${r} from ${r}/${cur2}`, "merge", { type: "openUrl", url: pr }),
        web && item(`View ${r} on ${hostName}`, "cloud", { type: "openUrl", url: web })),
      section(item(target.hidden ? "Show" : "Hide", "check", { type: "remoteView", op: "hide", remote: r }), item(target.solo ? "Show all remotes" : "Solo", "graph", { type: "remoteView", op: "solo", remote: r })),
      section(web && item(`Copy link to remote: ${r}`, "copy", { type: "copy", text: web })),
    ];
  } else if (target.kind === "pullmenu") {
    const up = target.upstream;
    sections = [
      section(item("Fetch all", "fetch", { type: "fetch" })),
      section(up && item("Pull (fast-forward if possible)", "fetch", { type: "pull", upstream: up, mode: "ffpossible" }),
        up && item("Pull (fast-forward only)", "fetch", { type: "pull", upstream: up, mode: "ff" }),
        up && item("Pull (rebase)", "rebase", { type: "pull", upstream: up, mode: "rebase" })),
    ];
  } else if (target.kind === "worktree") {
    sections = [
      section(item("Open in a new tab", "folder", { type: "newTab", folder: target.path })),
      section(!target.main && item("Remove worktree…", "trash", { type: "worktreeRemove", path: target.path })),
      section(item("Copy path", "copy", { type: "copy", text: target.path })),
    ];
  } else if (target.kind === "stash" || c?.stash) {
    const { ref, hash } = c, short = shortHash(hash);
    sections = [
      section(item("Apply stash…", "stash", { type: "stashApply", ref, hash, short }), item("Pop stash…", "stash", { type: "stashPop", ref, hash, short })),
      section(item("Create branch from stash…", "plus", { type: "stashBranch", ref, hash, short }), item("Drop stash…", "trash", { type: "stashDrop", ref, hash, short })),
      section(item("Copy stash message", "copy", { type: "copy", text: c.subject })),
    ];
  } else if (target.kind === "branch") {
    const name = target.name, current = name === ctx.current, up = ctx.upstreams?.[name], k = commitSections(c, cur, ctx);
    sections = [
      section(current && up && item("Pull (fast-forward if possible)", "fetch", { type: "pull", upstream: up, mode: "ffpossible" }),
        ctx.remotes.length > 0 && item("Push", "push", { type: "push", name }),
        item("Set Upstream…", "branch", { type: "setUpstream", name, suggest: up ?? `${ctx.remotes[0] ?? "origin"}/${name}` })),
      section(!current && item("Checkout branch", "branch", { type: "checkout", name }),
        !current && item(`Merge into ${cur}…`, "merge", { type: "merge", ref: name, what: `branch ${name}` }),
        !current && item(`Rebase ${cur} on this branch…`, "rebase", { type: "rebase", ref: name, what: `branch ${name}` })),
      k.checkout, k.worktree, k.make, k.edit,
      section(item("Apply patch…", "revert", { type: "applyPatch" }), item("Rename branch…", "rename", { type: "renameBranch", name }),
        !current && item("Delete branch…", "trash", { type: "deleteBranch", name })),
      section(ctx.web && ctx.remotes.length > 0 && item(`Push ${name} and start a pull request`, "merge", { type: "pushPr", name, remote: up ? up.split("/")[0] : ctx.webRemote, url: prLink(ctx.web, name) })),
      section(item("Copy branch name", "copy", { type: "copy", text: name }), item("Copy commit sha", "copy", { type: "copy", text: c.hash }),
        ctx.web && item(`Copy link to branch: ${ctx.webRemote}/${name}`, "cloud", { type: "copy", text: branchLink(ctx.web, name) }),
        ...k.links),
      viewItems(`refs/heads/${name}`, ctx), k.compare, k.tag,
    ];
  } else if (target.kind === "remote") {
    const name = target.name, slash = name.indexOf("/"), remote = name.slice(0, slash), branch = name.slice(slash + 1);
    const local = ctx.branches.includes(branch), k = commitSections(c, cur, ctx);
    sections = [
      section(branch !== ctx.current && (local
        ? item(`Checkout ${branch}`, "branch", { type: "checkout", name: branch })
        : item(`Checkout ${name}`, "branch", { type: "checkoutRemote", name, remote, branch })),
        item(`Merge ${name} into ${cur}…`, "merge", { type: "merge", ref: name, what: `remote branch ${name}` })),
      k.worktree, k.make, k.edit,
      section(ctx.web && item(`Start a pull request from ${name}`, "merge", { type: "openUrl", url: prLink(ctx.web, branch) })),
      section(item(`Delete ${name}…`, "trash", { type: "deleteRemoteBranch", name, remote, branch })),
      section(item("Copy branch name", "copy", { type: "copy", text: name }), item("Copy commit sha", "copy", { type: "copy", text: c.hash }),
        ctx.web && item(`Copy link to branch: ${name}`, "cloud", { type: "copy", text: branchLink(ctx.web, branch) }), ...k.links),
      viewItems(`refs/remotes/${name}`, ctx), k.compare, k.tag,
    ];
  } else if (target.kind === "tag") {
    const name = target.name;
    sections = [
      section(item("Delete tag…", "trash", { type: "deleteTag", name })),
      section(ctx.remotes.length > 0 && item("Push tag…", "push", { type: "pushTag", name })),
      section(item("Copy tag name", "copy", { type: "copy", text: name })),
    ];
  } else {
    const k = commitSections(c, cur, ctx);
    sections = [k.checkout, k.worktree, k.make, k.edit,
      section(item("Copy commit sha", "copy", { type: "copy", text: c.hash }), ...k.links),
      k.compare, k.tag];
  }
  const out = [];
  for (const s of sections.filter((s) => s.length)) { if (out.length) out.push({ separator: true }); out.push(...s); }
  return out;
}

export const menuHeight = (items) => 10 + items.reduce((n, i) => n + (i.separator ? 9 : 30), 0);

const remoteChoice = (ctx) => ({ id: "remote", label: "Remote", value: ctx.remotes.includes("origin") ? "origin" : ctx.remotes[0],
  options: ctx.remotes.map((r) => ({ value: r, label: r })) });
const mergeNote = (a) => (a.merge ? " It's a merge commit: its changes against its first parent are used." : "");

// The dialog an action asks first, or null when it runs at once.
// A Manygit row's menu. Herdr's own first: an agent's tab (most picked first, as
// its + menu) or a terminal in the repository. Then what the row's ↑/↓ asks for,
// its uncommitted changes, and its links.
function repoMenu(r, ctx) {
  const st = r.status ?? {}, branch = st.branch, remote = ctx.remotes.length > 0;
  const pull = remote && st.upstream && !st.gone && item("Pull…", "fetch", { type: "pull", upstream: st.upstream });
  const push = remote && branch && item(st.upstream ? "Push…" : "Push and set upstream…", "push", { type: "push", name: branch });
  const fetch = remote && item("Fetch", "refresh", { type: "fetch" });
  const sync = st.behind && !st.ahead ? [pull, fetch, push] : st.ahead && !st.behind ? [push, fetch, pull]
    : !st.upstream ? [push, fetch] : [fetch, pull, push];
  return [
    [...r.agents.slice(0, 3).map((a) => ({ ...item(`New ${a.name} tab`, a.icon ?? "plus", { type: "newTab", folder: r.path, name: a.name, argv: a.run }), image: Boolean(a.icon) && !a.tint })),
      item("New terminal tab", "plus", { type: "newTab", folder: r.path })],
    section(...sync),
    st.dirty > 0 ? section(item("Commit…", "commit", { type: "commit", staged: st.staged > 0 }),
      item("Stash uncommitted changes…", "stash", { type: "stash" }),
      item("Reset uncommitted changes…", "reset", { type: "resetUncommitted" })) : [],
    section(r.web && item(`Open on ${r.web.split("/")[2]}`, "cloud", { type: "openUrl", url: r.web }),
      item("Copy path", "copy", { type: "copy", text: r.path }),
      branch && item("Copy branch name", "copy", { type: "copy", text: branch })),
  ].filter((s) => s.length).flatMap((s, i) => (i ? [{ separator: true }, ...s] : s));
}

export function dialogFor(action, ctx) {
  const cur = currentName(ctx), a = action;
  switch (a.type) {
    case "checkoutRemote": return { title: "Checkout remote branch", detail: `Create a local branch that tracks ${a.name}, and check it out.`,
      inputs: [{ id: "name", label: "Local branch name", value: a.branch }], confirm: "Checkout" };
    case "checkoutCommit": return { title: "Checkout commit", detail: `Check out commit ${a.short}? You'll be on a detached HEAD: new commits belong to no branch until you create one.`, confirm: "Checkout" };
    case "createBranch": return { title: "Create branch", detail: `At commit ${a.short}.`,
      inputs: [{ id: "name", label: "Branch name", value: "" }], checks: [{ id: "checkout", label: "Check out the new branch", value: false }], confirm: "Create" };
    case "addTag": return { title: a.annotated ? "Create annotated tag" : "Create tag", detail: `At commit ${a.short}.`,
      inputs: [{ id: "name", label: "Tag name", value: "" }, ...(a.annotated ? [{ id: "message", label: "Message", value: "", text: true }] : [])], confirm: "Add tag" };
    case "editMessage": return { title: "Edit commit message", detail: a.hash === ctx.head ? "Rewrites the last commit. The whole message is replaced by this text."
      : "Rewrites this commit and the ones after it. The whole message is replaced by this text. Commits already pushed would need a force push.",
      inputs: [{ id: "message", label: "Message", value: a.subject ?? "", text: true }], confirm: "Save" };
    case "dropCommit": return { title: "Drop commit", detail: `Remove commit ${a.short} from ${cur}'s history? The commits after it are rewritten. Commits already pushed would need a force push.`, confirm: "Drop", danger: true };
    case "setUpstream": return { title: "Set upstream", detail: `Make ${a.name} track a remote branch.`, inputs: [{ id: "upstream", label: "Remote branch", value: a.suggest ?? "" }], confirm: "Set upstream" };
    case "applyPatch": return { title: "Apply patch", detail: "Apply a patch file to the working tree.", inputs: [{ id: "path", label: "Patch file (full path)", value: "", text: true }], confirm: "Apply" };
    case "renameBranch": return { title: "Rename branch", detail: `Rename ${a.name}.`, inputs: [{ id: "name", label: "New name", value: a.name }], confirm: "Rename" };
    case "deleteBranch": return { title: "Delete branch", detail: `Delete the local branch ${a.name}?`,
      checks: [{ id: "force", label: "Force delete, even if it isn't merged", value: false }], confirm: "Delete", danger: true };
    case "deleteRemoteBranch": return { title: "Delete remote branch", detail: `Delete ${a.branch} on ${a.remote}? This changes the remote for everyone who uses it.`, confirm: "Delete", danger: true };
    case "deleteTag": return { title: "Delete tag", detail: `Delete the local tag ${a.name}?`, confirm: "Delete", danger: true };
    case "merge": return { title: "Merge", detail: `Merge ${a.what} into ${cur}?`,
      checks: [{ id: "noff", label: "Create a merge commit even if it could fast-forward", value: false }], confirm: "Merge" };
    case "rebase": return { title: "Rebase", detail: `Rebase ${cur} on ${a.what}?`, confirm: "Rebase" };
    case "cherryPick": return { title: "Cherry pick", detail: `Apply commit ${a.short} on top of ${cur}?${mergeNote(a)}`, confirm: "Cherry pick" };
    case "revert": return { title: "Revert", detail: `Add a commit to ${cur} that undoes ${a.short}?${mergeNote(a)}`, confirm: "Revert" };
    case "reset": return { title: "Reset", detail: `Move ${cur} to commit ${a.short}.`, confirm: "Reset",
      choice: { id: "mode", label: "Mode", value: "mixed", options: [
        { value: "soft", label: "Soft", detail: "Keep every change, staged" },
        { value: "mixed", label: "Mixed", detail: "Keep every change, unstaged" },
        { value: "hard", label: "Hard", detail: "Discard every change", danger: true }] } };
    case "push": return { title: "Push branch", detail: `Push ${a.name}.`, choice: remoteChoice(ctx),
      checks: [{ id: "upstream", label: "Set as upstream", value: true }, { id: "force", label: "Force push (overwrite the remote branch)", value: false }], confirm: "Push" };
    case "pushTag": return { title: "Push tag", detail: `Push the tag ${a.name}.`, choice: remoteChoice(ctx), confirm: "Push" };
    case "commit": return { title: "Commit", detail: ctx.current ? `Commit to ${ctx.current}.` : "You're on a detached HEAD: the commit belongs to no branch until you create one.",
      inputs: [{ id: "message", label: "Message", value: "", text: true }],
      // With changes already staged, commit just those unless the person ticks this.
      checks: [{ id: "all", label: "Stage every change first (untracked too)", value: !a.staged }], confirm: "Commit" };
    case "pull": if (a.mode) return null; // picked from the Pull menu: no questions
      return { title: "Pull", detail: `Bring ${cur} up to date with ${a.upstream}.`, confirm: "Pull",
      choice: { id: "mode", label: "How", value: "ffpossible", options: [
        { value: "ffpossible", label: "Fast-forward if possible", detail: "Merges only when it can't fast-forward" },
        { value: "ff", label: "Fast-forward only", detail: "Changes nothing if it can't fast-forward" },
        { value: "rebase", label: "Rebase", detail: "Replay your commits on top of the remote's" }] } };
    case "discard": return { title: "Discard changes", detail: `Throw away the changes to ${a.label}? This can't be undone${a.untracked?.length ? ", and new files in it are deleted" : ""}.`, confirm: "Discard", danger: true };
    case "discardAll": return { title: "Discard all changes", detail: "Throw away every change to tracked files and delete every new file? This can't be undone.", confirm: "Discard everything", danger: true };
    case "createFile": return { title: "Create a file", detail: `In ${a.dir}/`, inputs: [{ id: "name", label: "File name", value: "", text: true }], confirm: "Create" };
    case "stash": return { title: a.paths ? `Stash ${a.paths.length === 1 ? a.paths[0] : `${a.paths.length} files`}` : "Stash uncommitted changes", inputs: [{ id: "message", label: "Message", value: "", optional: true }],
      checks: [{ id: "untracked", label: "Include untracked files", value: true }], confirm: "Stash" };
    case "worktreeAdd": return { title: "Add worktree", detail: "Check a branch out in its own folder, beside this one.",
      inputs: [{ id: "name", label: "Branch", value: "", optional: Boolean(a.from) }, { id: "path", label: "Folder (full path)", value: a.suggest ?? "", text: true }],
      checks: [{ id: "create", label: a.from ? `Create a new branch at ${a.short} (otherwise a detached checkout)` : "Create it as a new branch (from the current commit)", value: true }], confirm: "Add worktree" };
    case "worktreeRemove": return { title: "Remove worktree", detail: `Remove the worktree at ${a.path}? Its folder is deleted; the branch stays.`,
      checks: [{ id: "force", label: "Force, even with uncommitted changes", value: false }], confirm: "Remove", danger: true };
    case "editRemote": return { title: `Edit ${a.remote}`, detail: "Rename the remote or change where it points.",
      inputs: [{ id: "name", label: "Name", value: a.remote }, { id: "url", label: "URL", value: a.url ?? "", text: true }], confirm: "Save" };
    case "removeRemote": return { title: "Remove remote", detail: `Remove ${a.remote}? Its remote-tracking branches are deleted here. Nothing changes on the server.`, confirm: "Remove", danger: true };
    case "cloudPatch": return { title: "Share as Cloud Patch", detail: `Upload commit ${a.short} as a patch to a secret GitHub gist, using the GitHub account \`gh\` is signed in to. Anyone with the link can read it. The link is copied.`, confirm: "Upload" };
    case "stashApply": return { title: "Apply stash", detail: `Apply ${a.ref} to the working tree. It stays in the stash list.`, confirm: "Apply" };
    case "stashPop": return { title: "Pop stash", detail: `Apply ${a.ref} to the working tree and remove it from the stash list. If it conflicts it stays in the list.`, confirm: "Pop" };
    case "stashDrop": return { title: "Drop stash", detail: `Delete ${a.ref}? Its changes are lost.`, confirm: "Drop", danger: true };
    case "stashBranch": return { title: "Create branch from stash", detail: `Check out a new branch at the commit ${a.ref} was made on, apply it there and drop it.`,
      inputs: [{ id: "name", label: "Branch name", value: "" }], confirm: "Create" };
    case "resetUncommitted": return { title: "Reset uncommitted changes", detail: "Reset the working tree to HEAD.", confirm: "Reset",
      choice: { id: "mode", label: "Mode", value: "mixed", options: [
        { value: "mixed", label: "Mixed", detail: "Unstage everything, keep the changes" },
        { value: "hard", label: "Hard", detail: "Discard every change to tracked files", danger: true }] } };
    default: return null;
  }
}

export function dialogHeight(spec) {
  const detail = spec.detail ? Math.ceil(spec.detail.length / 52) * 19 + 8 : 0;
  return Math.ceil(36 + 26 + detail + (spec.inputs ?? []).length * 66 + (spec.checks ?? []).length * 30
    + (spec.choice ? 24 + spec.choice.options.length * 42 : 0) + 30 + 52);
}

const values = (spec) => {
  const v = {};
  for (const i of spec?.inputs ?? []) v[i.id] = i.value ?? "";
  for (const c of spec?.checks ?? []) v[c.id] = c.value;
  if (spec?.choice) v[spec.choice.id] = spec.choice.value;
  return v;
};
export const initialValues = (action, ctx) => values(dialogFor(action, ctx));

// What's wrong with the typed values, or null. A name never reaches git as an option.
export function validate(action, v, ctx) {
  const spec = dialogFor(action, ctx);
  for (const input of spec?.inputs ?? []) {
    const text = String(v[input.id] ?? "").trim();
    if (input.optional) continue;
    if (!text) return `${input.label} is empty.`;
    if (input.text) continue; // free text, passed as one argument after its option
    if (text.startsWith("-") || /\s/.test(text)) return `${input.label} can't start with "-" or contain spaces.`;
  }
  if (spec?.choice && !spec.choice.options.some((o) => o.value === v[spec.choice.id])) return `Pick a ${spec.choice.label.toLowerCase()}.`;
  return null;
}

// The git commands an action runs, in order.
export function commandsFor(a, v = {}, ctx = {}) {
  // Validate again at the execution boundary, including actions without dialogs.
  const hashes = ["checkoutCommit", "createBranch", "addTag", "cherryPick", "revert", "reset"];
  const names = ["checkout", "checkoutRemote", "renameBranch", "deleteBranch", "deleteRemoteBranch", "deleteTag", "push", "pushTag"];
  if (hashes.includes(a.type) && !objectId(a.hash)) throw new Error("Invalid commit identity");
  if (names.includes(a.type) && !refName(a.name)) throw new Error("Invalid ref name");
  if (["merge", "rebase"].includes(a.type) && !refName(a.ref)) throw new Error("Invalid ref name");
  if (a.type === "deleteRemoteBranch" && (!refName(a.remote) || !refName(a.branch))) throw new Error("Invalid remote branch");
  if (["checkoutRemote", "createBranch", "addTag", "renameBranch"].includes(a.type) && !refName(String(v.name ?? "").trim())) throw new Error("Invalid ref name");
  if (["push", "pushTag"].includes(a.type) && (!refName(v.remote) || !ctx.remotes?.includes(v.remote))) throw new Error("Invalid remote");
  if (a.type.startsWith("stash") && a.type !== "stash" && (!/^stash@\{\d+\}$/.test(a.ref ?? "") || !objectId(a.hash))) throw new Error("Invalid stash");
  if (a.type === "stashBranch" && !refName(String(v.name ?? "").trim())) throw new Error("Invalid ref name");
  if (a.type === "pull" && (v.mode ?? a.mode) !== undefined && !["ffpossible", "ff", "merge", "rebase"].includes(v.mode ?? a.mode)) throw new Error("Invalid pull mode");
  if (["editMessage", "dropCommit"].includes(a.type) && !objectId(a.hash)) throw new Error("Invalid commit identity");
  if (a.type === "swapCommits" && !objectId(a.older)) throw new Error("Invalid commit identity");
  if (a.type === "editMessage" && !String(v.message ?? "").trim()) throw new Error("Empty commit message");
  if (a.type === "addTag" && a.annotated && !String(v.message ?? "").trim()) throw new Error("An annotated tag needs a message");
  if (a.type === "setUpstream" && (!refName(a.name) || !refName(String(v.upstream ?? "").trim()))) throw new Error("Invalid ref name");
  if (a.type === "applyPatch" && !/^\//.test(String(v.path ?? "").trim())) throw new Error("The patch must be a full path starting with /");
  if (["fetchRemote", "editRemote", "removeRemote"].includes(a.type) && !refName(a.remote)) throw new Error("Invalid remote");
  if (a.type === "editRemote") {
    if (!refName(String(v.name ?? "").trim())) throw new Error("Invalid remote name");
    const u = String(v.url ?? "").trim();
    if (!u || u.startsWith("-")) throw new Error("Invalid URL");
  }
  if (a.type === "cloudPatch" && !objectId(a.hash)) throw new Error("Invalid commit identity");
  if (a.type === "interactiveRebase") {
    const todo = a.todo ?? [];
    if (!objectId(a.base) || !todo.length || !todo.every((t) => objectId(t.hash) && ["pick", "reword", "squash", "fixup", "drop"].includes(t.action))) throw new Error("Invalid rebase plan");
    const first = todo.find((t) => t.action !== "drop");
    if (!first) throw new Error("Every commit is dropped. Use Reset instead.");
    if (["squash", "fixup"].includes(first.action)) throw new Error("The oldest commit that stays can't be squashed or fixed up into nothing.");
    if (todo.some((t) => t.action === "reword" && !String(t.message ?? "").trim())) throw new Error("A reworded commit needs a message.");
  }
  const relPath = (p) => typeof p === "string" && p && !p.includes("\0") && !p.includes("\n") && !p.startsWith("/") && !p.startsWith("-") && !p.split("/").includes("..");
  if (["stage", "unstage", "discard"].includes(a.type) && !(Array.isArray(a.paths) && a.paths.length && a.paths.every(relPath))) throw new Error("Invalid file list");
  if (a.type === "stash" && a.paths && !(Array.isArray(a.paths) && a.paths.length && a.paths.every(relPath))) throw new Error("Invalid file list");
  if (a.type === "ignorePath" && (!relPath(a.pattern.replace(/\/$/, "")))) throw new Error("Invalid path");
  if (a.type === "createFile" && !(relPath(a.dir) && relPath(String(v.name ?? "").trim()) && !String(v.name).includes("/"))) throw new Error("Invalid file name");
  if (a.type === "commitStaged" && !String(v.summary ?? "").trim()) throw new Error("Empty commit message");
  if (a.type === "worktreeAdd") {
    if (a.from && !objectId(a.from)) throw new Error("Invalid commit identity");
    if ((!a.from || v.create) && !refName(String(v.name ?? "").trim())) throw new Error("Invalid ref name");
    if (!/^\//.test(String(v.path ?? "").trim())) throw new Error("The folder must be a full path starting with /");
  }
  if (a.type === "worktreeRemove" && !/^\//.test(a.path ?? "")) throw new Error("Invalid worktree path");
  if (a.type === "reset" && !["soft", "mixed", "hard"].includes(v.mode)) throw new Error("Invalid reset mode");
  if (a.type === "resetUncommitted" && !["mixed", "hard"].includes(v.mode)) throw new Error("Invalid reset mode");
  if (a.type === "commit" && !String(v.message ?? "").trim()) throw new Error("Empty commit message");
  const name = String(v.name ?? "").trim(), message = String(v.message ?? "").trim();
  switch (a.type) {
    // "--" ends the arguments: a branch deleted since the graph was drawn fails
    // instead of naming a path to restore from the index.
    case "checkout": return [["checkout", a.name, "--"]];
    case "checkoutRemote": return [["checkout", "-b", name, "--track", a.name]];
    case "checkoutCommit": return [["checkout", "--detach", a.hash]];
    case "createBranch": return [v.checkout ? ["checkout", "-b", name, a.hash] : ["branch", name, a.hash]];
    case "addTag": return [message ? ["tag", "-a", name, "-m", message, a.hash] : ["tag", name, a.hash]];
    case "renameBranch": return [["branch", "-m", a.name, name]];
    case "deleteBranch": return [["branch", v.force ? "-D" : "-d", a.name]];
    case "deleteRemoteBranch": return [["push", a.remote, "--delete", a.branch]];
    case "deleteTag": return [["tag", "-d", a.name]];
    // A conflict can't be resolved here, so these are undone when they fail: the repository is left as it was.
    case "merge": return [{ args: ["merge", "--no-edit", ...(v.noff ? ["--no-ff"] : []), a.ref], abortWith: ["merge", "--abort"] }];
    case "rebase": return [{ args: ["rebase", a.ref], abortWith: ["rebase", "--abort"] }];
    case "cherryPick": return [{ args: ["cherry-pick", ...(a.merge ? ["-m", "1"] : []), a.hash], abortWith: ["cherry-pick", "--abort"] }];
    case "revert": return [{ args: ["revert", "--no-edit", ...(a.merge ? ["-m", "1"] : []), a.hash], abortWith: ["revert", "--abort"] }];
    case "reset": return [["reset", `--${v.mode}`, a.hash]];
    // Force means --force-with-lease: it still refuses if someone pushed to the branch since you last fetched.
    case "push": return [["push", ...(v.upstream ? ["--set-upstream"] : []), ...(v.force ? ["--force-with-lease"] : []), v.remote, a.name]];
    case "pushTag": return [["push", v.remote, `refs/tags/${a.name}`]];
    // The message is -m's own argument, so one starting with "-" stays a message.
    case "commit": return [...(v.all ? [["add", "--all"]] : []), ["commit", "-m", message]];
    // Fast-forward only, as manygit pulls: never a merge or a rebase.
    case "pull": { const mode = v.mode ?? a.mode ?? "ff";
      return [mode === "ffpossible" ? { args: ["pull", "--ff", "--no-rebase", "--no-edit"], abortWith: ["merge", "--abort"] }
        : mode === "merge" ? { args: ["pull", "--no-rebase", "--no-edit"], abortWith: ["merge", "--abort"] }
        : mode === "rebase" ? { args: ["pull", "--rebase"], abortWith: ["rebase", "--abort"] } : ["pull", "--ff-only", "--quiet"]]; }
    case "cloudPatch": return [{ sh: `git format-patch -1 --stdout ${a.hash} | gh gist create --filename ${a.hash.slice(0, 9)}.patch --desc ${JSON.stringify("Patch " + a.hash.slice(0, 9))} -`, quiet: true }];
    case "interactiveRebase": {
      // The todo is handed to git as a variable and written by a tiny editor; a reworded commit is amended right after its pick.
      const q = (s) => `'${String(s).replace(/\r?\n/g, " ").replace(/'/g, `'\\''`)}'`;
      const text = a.todo.map((t) => (t.action === "reword" ? `pick ${t.hash}\nexec git commit --amend --only -q -m ${q(t.message)}` : `${t.action} ${t.hash}`)).join("\n") + "\n";
      return [{ env: { GIT_SEQUENCE_EDITOR: `sh -c 'printf "%s" "$EB_TODO" > "$1"' sh`, GIT_EDITOR: "true", EB_TODO: text }, args: ["rebase", "-i", "--autostash", a.base], abortOnFail: true }];
    }
    case "fetchRemote": return [["fetch", a.remote]];
    case "removeRemote": return [["remote", "remove", a.remote]];
    case "editRemote": { const to = String(v.name).trim(), url = String(v.url).trim(), cmds = [];
      if (to !== a.remote) cmds.push(["remote", "rename", a.remote, to]);
      if (url !== a.url) cmds.push(["remote", "set-url", to, url]);
      return cmds.length ? cmds : [["remote", "get-url", to]]; }
    case "editMessage": { const body = String(v.description ?? "").trim(), msgs = body ? ["-m", message, "-m", body] : ["-m", message];
      return a.hash === ctx.head ? [["commit", "--amend", "--only", ...msgs]] : [
      // Stop on the commit, amend it, carry on: the rebase is undone if any step fails.
      { env: { GIT_SEQUENCE_EDITOR: "perl -0pi -e 's/^pick/edit/m'" }, args: ["rebase", "-i", "--autostash", `${a.hash}^`], abortOnFail: true },
      { args: ["commit", "--amend", "--only", ...msgs], abortOnFail: true },
      { env: { GIT_EDITOR: "true" }, args: ["rebase", "--continue"], abortOnFail: true }]; }
    case "dropCommit": return [{ args: ["rebase", "--autostash", "--onto", `${a.hash}^`, a.hash], abortOnFail: true }];
    case "swapCommits": return [{ env: { GIT_SEQUENCE_EDITOR: "perl -0pi -e 's/^(pick [^\\n]*\\n)(pick [^\\n]*\\n)/$2$1/m'" }, args: ["rebase", "-i", "--autostash", `${a.older}^`], abortOnFail: true }];
    case "setUpstream": return [["branch", `--set-upstream-to=${String(v.upstream).trim()}`, a.name]];
    case "applyPatch": return [["apply", String(v.path).trim()]];
    case "worktreeAdd": if (a.from) return [v.create ? ["worktree", "add", "-b", name, String(v.path).trim(), a.from] : ["worktree", "add", "--detach", String(v.path).trim(), a.from]];
      return [v.create ? ["worktree", "add", "-b", name, String(v.path).trim()] : ["worktree", "add", String(v.path).trim(), name]];
    case "worktreeRemove": return [["worktree", "remove", ...(v.force ? ["--force"] : []), a.path]];
    case "stash": return [["stash", "push", ...(v.untracked || a.paths ? ["--include-untracked"] : []), ...(message ? ["-m", message] : []), ...(a.paths ? ["--", ...a.paths] : [])]];
    case "stage": return [["add", "-A", "--", ...a.paths]];
    case "unstage": return [["restore", "--staged", "--", ...a.paths]];
    case "stageAll": return [["add", "-A"]];
    case "unstageAll": return [["restore", "--staged", "."]];
    case "discard": return [["restore", "--source=HEAD", "--staged", "--worktree", "--", ...a.paths], ...(a.untracked?.length ? [["clean", "-f", "-d", "--", ...a.untracked]] : [])];
    case "discardAll": return [["reset", "--hard", "HEAD"], ["clean", "-f", "-d"]];
    case "ignorePath": return [{ sh: `[ -s .gitignore ] && [ -n "$(tail -c1 .gitignore)" ] && echo >> .gitignore; printf '%s\\n' "$EB_P" >> .gitignore`, env: { EB_P: a.pattern } }];
    case "createFile": { const f = `${a.dir}/${String(v.name).trim()}`.replace(/^\.\//, "");
      return [{ sh: `[ -e "$EB_F" ] && { echo "That file already exists" >&2; exit 1; }; mkdir -p "$(dirname "$EB_F")" && : > "$EB_F"`, env: { EB_F: f } }]; }
    case "commitStaged": { const desc = String(v.description ?? "").trim();
      return [["commit", ...(v.amend ? ["--amend"] : []), ...(v.signoff ? ["-s"] : []), ...(v.noVerify ? ["--no-verify"] : []), "-m", String(v.summary).trim(), ...(desc ? ["-m", desc] : [])]]; }
    case "stashApply": return [["stash", "apply", a.ref]];
    case "stashPop": return [["stash", "pop", a.ref]];
    case "stashDrop": return [["stash", "drop", a.ref]];
    case "stashBranch": return [["stash", "branch", name, a.ref]];
    case "resetUncommitted": return [["reset", `--${v.mode}`, "HEAD"]];
    case "fetch": return [["fetch", "--all"]];
    default: throw new Error("Unknown Git action");
  }
}

export function doneText(a, v = {}) {
  const name = String(v.name ?? "").trim();
  switch (a.type) {
    case "checkout": return `Checked out ${a.name}`;
    case "checkoutRemote": return `Checked out ${name}, tracking ${a.name}`;
    case "checkoutCommit": return `Checked out ${a.short}`;
    case "createBranch": return `Created branch ${name}`;
    case "addTag": return `Tagged ${a.short} as ${name}`;
    case "renameBranch": return `Renamed ${a.name} to ${name}`;
    case "deleteBranch": return `Deleted branch ${a.name}`;
    case "deleteRemoteBranch": return `Deleted ${a.name}`;
    case "deleteTag": return `Deleted tag ${a.name}`;
    case "merge": return `Merged ${a.what}`;
    case "rebase": return `Rebased on ${a.what}`;
    case "cherryPick": return `Cherry-picked ${a.short}`;
    case "revert": return `Reverted ${a.short}`;
    case "reset": return `Reset to ${a.short} (${v.mode})`;
    case "push": return v.force ? `Force pushed ${a.name} to ${v.remote}` : `Pushed ${a.name} to ${v.remote}`;
    case "pushTag": return `Pushed tag ${a.name} to ${v.remote}`;
    case "commit": return "Committed";
    case "pull": return `Pulled ${a.upstream}`;
    case "stash": return a.paths ? "Stashed the selected changes" : "Stashed uncommitted changes";
    case "stage": return "Staged";
    case "unstage": return "Unstaged";
    case "stageAll": return "Staged all changes";
    case "unstageAll": return "Unstaged all changes";
    case "discard": return "Changes discarded";
    case "discardAll": return "All changes discarded";
    case "ignorePath": return `Added ${a.pattern} to .gitignore`;
    case "createFile": return "File created";
    case "commitStaged": return v.amend ? "Commit amended" : "Committed";
    case "cloudPatch": return "Cloud patch created: the link is copied";
    case "interactiveRebase": return "Rebase finished";
    case "fetchRemote": return `Fetched ${a.remote}`;
    case "removeRemote": return `Removed ${a.remote}`;
    case "editRemote": return `Updated ${a.remote}`;
    case "editMessage": return "Commit message changed";
    case "dropCommit": return `Dropped ${a.short}`;
    case "swapCommits": return "Moved the commit";
    case "setUpstream": return `${a.name} now tracks ${String(v.upstream ?? "").trim()}`;
    case "applyPatch": return "Patch applied";
    case "worktreeAdd": return `Added worktree ${name || "(detached)"}`;
    case "worktreeRemove": return "Removed worktree";
    case "stashApply": return `Applied ${a.ref}`;
    case "stashPop": return `Popped ${a.ref}`;
    case "stashDrop": return `Dropped ${a.ref}`;
    case "stashBranch": return `Created branch ${name} from ${a.ref}`;
    case "resetUncommitted": return `Reset uncommitted changes (${v.mode})`;
    case "fetch": return "Fetched";
    default: return "Done";
  }
}

// Git's own words, without its hints.
export function gitError(result) {
  const lines = (result.stderr || result.stdout || "").split("\n").map((l) => l.trimEnd()).filter((l) => l && !l.startsWith("hint:"));
  return lines.slice(-6).join("\n") || `git exited with ${result.code}`;
}

// The files a commit changed against its first parent, joined from
// --name-status and --numstat (renames off, so the paths match).
export function fileArgs(commit) {
  checkCommit(commit);
  const range = commit.parents.length ? [commit.parents[0], commit.hash] : null;
  const base = range ? ["diff", "--no-renames", "--no-ext-diff", ...range] : ["diff-tree", "--root", "--no-commit-id", "-r", "--no-renames", commit.hash];
  return { status: [...base, "--name-status"], numstat: [...base, "--numstat"] };
}

export function joinFiles(statusText, numstatText) {
  const stats = new Map();
  for (const line of numstatText.split("\n").filter(Boolean)) {
    const [a, d, ...path] = line.split("\t");
    stats.set(path.join("\t"), { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" });
  }
  return statusText.split("\n").filter(Boolean).map((line) => {
    const [s, ...path] = line.split("\t"), p = path.join("\t");
    return { path: p, status: s[0], ...(stats.get(p) ?? { add: 0, del: 0 }) };
  });
}

// extra: the viewer's context (-U) and whitespace (-w) choices.
export function diffArgs(commit, path, extra = []) {
  if (!commit.uncommitted) checkCommit(commit);
  const opts = ["--no-color", "--no-ext-diff", "--no-textconv", ...extra];
  if (commit.uncommitted) return ["diff", ...opts, "HEAD", "--", path];
  if (!commit.parents.length) return ["show", ...opts, "--format=", commit.hash, "--", path];
  return ["diff", ...opts, commit.parents[0], commit.hash, "--", path];
}

// Numbers each diff line once, so a frame only draws the rows on screen.
// limit: how many lines to keep (whole-file views of big files need far more than a hunk does).
export function diffRows(text, limit = 3000) {
  const all = text.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
  if (first < 0) return null;
  let old = 0, next = 0;
  return all.slice(first, first + limit).map((raw) => {
    const line = raw.length > 2000 ? raw.slice(0, 2000) + "…" : raw;
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (m) { old = +m[1]; next = +m[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: line.slice(1) || " " };
    if (kind === "+") return { kind, number: next++, text: line.slice(1) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: line.slice(1) || " " }; }
    return { kind: "", text: line };
  });
}
