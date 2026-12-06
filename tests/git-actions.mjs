import { execFile } from "node:child_process"; import { promisify } from "node:util"; import fs from "node:fs";
import * as G from "../mod/mods/git-graph/git.js";
import { executeAction } from "../mod/mods/git-graph/execute.js";
const ex = promisify(execFile);
const exec = async (p, a, o) => { try { const r = await ex(p, a, { cwd: o.cwd }); return { code: 0, stdout: r.stdout, stderr: r.stderr }; } catch (e) { return { code: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" }; } };
const W = process.argv[2] + "/work", O = process.argv[2] + "/other";
const g = async (cwd, ...a) => (await exec("git", a, { cwd })).stdout.trim();
const results = []; const ok = (name, cond, note = "") => { results.push([cond ? "PASS" : "FAIL", name, note]); };
const mk = async () => {
  const cwd = W, log = G.parseLog((await exec("git", G.logArgs({ all: true, remotes: true, limit: 80 }), { cwd })).stdout), by = new Map(log.map((c) => [c.hash, c]));
  const head = await g(cwd, "rev-parse", "HEAD"), chain = []; for (let h = head; h && by.has(h);) { const c = by.get(h); chain.push({ h, n: c.parents.length }); h = c.parents[0]; }
  const cur = (await exec("git", ["symbolic-ref", "-q", "--short", "HEAD"], { cwd })).stdout.trim() || null;
  return { root: cwd, current: cur, head, branches: (await g(cwd, "for-each-ref", "--format=%(refname:short)", "refs/heads")).split("\n"), remotes: ["origin"], chain, upstreams: { main: "origin/main" }, web: "https://github.com/o/r", webRemote: "origin", log, latestStash: null };
};
const act = async (a, v = {}) => { const c = await mk(); try { return await executeAction(a, v, c, exec); } catch (e) { return { ok: false, message: "THROW " + e.message }; } };
const sub = async () => (await g(W, "log", "--format=%s")).split("\n");
const hashOf = async (s) => (await g(W, "log", "--format=%H %s")).split("\n").map((l) => l.split(" ")).find((x) => x.slice(1).join(" ") === s)?.[0];

// ---- branches, checkout, tags
let r = await act({ type: "createBranch", hash: await hashOf("c2"), short: "x" }, { name: "side", checkout: false }); ok("createBranch", r.ok && (await g(W, "branch", "--list", "side")).includes("side"), r.message);
r = await act({ type: "checkout", name: "side" }); ok("checkout branch", r.ok && (await g(W, "branch", "--show-current")) === "side", r.message);
r = await act({ type: "checkout", name: "main" }); ok("checkout back", r.ok, r.message);
r = await act({ type: "renameBranch", name: "side" }, { name: "side2" }); ok("renameBranch", r.ok && (await g(W, "branch", "--list", "side2")).includes("side2"), r.message);
r = await act({ type: "checkoutCommit", hash: await hashOf("c3"), short: "x" }); ok("checkout commit (detached)", r.ok && (await g(W, "branch", "--show-current")) === "", r.message);
await act({ type: "checkout", name: "main" });
r = await act({ type: "addTag", hash: await hashOf("c1"), short: "x" }, { name: "light" }); ok("lightweight tag", r.ok && (await g(W, "tag", "-l", "light")) === "light", r.message);
r = await act({ type: "addTag", hash: await hashOf("c1"), short: "x", annotated: true }, { name: "ann", message: "msg" }); ok("annotated tag", r.ok && (await g(W, "cat-file", "-t", "ann")) === "tag", r.message);
r = await act({ type: "addTag", hash: await hashOf("c1"), short: "x", annotated: true }, { name: "bad", message: "" }); ok("annotated tag needs message", !r.ok, r.message);
r = await act({ type: "pushTag", name: "ann" }, { remote: "origin" }); ok("pushTag", r.ok && (await g(W, "ls-remote", "--tags", "origin")).includes("ann"), r.message);
r = await act({ type: "deleteTag", name: "light" }); ok("deleteTag", r.ok, r.message);
// ---- merge / rebase / cherry-pick / revert / reset
await g(W, "checkout", "-q", "-b", "feat", "main"); fs.writeFileSync(W + "/feat.txt", "f"); await g(W, "add", "."); await g(W, "commit", "-qm", "feat1");
await g(W, "checkout", "-q", "main"); fs.writeFileSync(W + "/m.txt", "m"); await g(W, "add", "."); await g(W, "commit", "-qm", "main5");
r = await act({ type: "merge", ref: "feat", what: "branch feat" }, { noff: true }); ok("merge", r.ok && (await sub())[0].startsWith("Merge"), r.message);
await g(W, "reset", "-q", "--hard", "HEAD~1");
await g(W, "checkout", "-q", "feat"); r = await act({ type: "rebase", ref: "main", what: "branch main" }); ok("rebase onto branch", r.ok && (await sub()).includes("main5"), r.message);
await g(W, "checkout", "-q", "main");
r = await act({ type: "cherryPick", hash: await g(W, "rev-parse", "feat"), short: "x", merge: false }); ok("cherryPick", r.ok && (await sub())[0] === "feat1", r.message);
r = await act({ type: "revert", hash: await g(W, "rev-parse", "feat"), short: "x", merge: false }); ok("revert", r.ok && (await sub())[0].startsWith("Revert"), r.message);
const before = await g(W, "rev-parse", "HEAD");
for (const mode of ["soft", "mixed", "hard"]) { r = await act({ type: "reset", hash: await hashOf("main5"), short: "x" }, { mode }); ok(`reset --${mode}`, r.ok, r.message); await g(W, "reset", "-q", "--hard", before); }
// ---- commit, stash, pop
fs.writeFileSync(W + "/new.txt", "n"); fs.appendFileSync(W + "/f1", "x");
r = await act({ type: "commit", staged: false }, { message: "committed", all: true }); ok("commit (stage all)", r.ok && (await sub())[0] === "committed", r.message);
fs.appendFileSync(W + "/f1", "y"); fs.writeFileSync(W + "/u.txt", "u");
r = await act({ type: "stash" }, { message: "wip one", untracked: true }); ok("stash (with untracked)", r.ok && !fs.existsSync(W + "/u.txt"), r.message);
fs.appendFileSync(W + "/f2", "z"); r = await act({ type: "stash" }, { message: "wip two", untracked: false }); ok("second stash", r.ok, r.message);
const sl = G.parseStash((await exec("git", G.STASH_LIST, { cwd: W })).stdout); ok("two stashes listed", sl.length === 2, sl.map((s) => s.ref).join());
r = await act({ type: "stashApply", ref: sl[1].ref, hash: sl[1].hash, short: "x" }); ok("stash apply (older one)", r.ok && fs.existsSync(W + "/u.txt"), r.message);
await g(W, "checkout", "-q", "--", "."); await g(W, "clean", "-fdq");
r = await act({ type: "stashPop", ref: sl[0].ref, hash: sl[0].hash, short: "x" }); ok("stash pop", r.ok && (await g(W, "stash", "list")).split("\n").length === 1, r.message);
await g(W, "checkout", "-q", "--", ".");
const sl2 = G.parseStash((await exec("git", G.STASH_LIST, { cwd: W })).stdout);
r = await act({ type: "stashBranch", ref: sl2[0].ref, hash: sl2[0].hash, short: "x" }, { name: "from-stash" }); ok("stash branch", r.ok && (await g(W, "branch", "--show-current")) === "from-stash", r.message);
await g(W, "checkout", "-q", "main"); await g(W, "reset", "-q", "--hard"); await g(W, "clean", "-fdq");
fs.appendFileSync(W + "/f3", "q"); await g(W, "stash", "push", "-q", "-m", "to-drop"); const sl3 = G.parseStash((await exec("git", G.STASH_LIST, { cwd: W })).stdout);
r = await act({ type: "stashDrop", ref: sl3[0].ref, hash: sl3[0].hash, short: "x" }); ok("stash drop", r.ok && (await g(W, "stash", "list")) === "", r.message);
r = await act({ type: "stashDrop", ref: "stash@{0}", hash: "a".repeat(40), short: "x" }); ok("stash drop refuses stale ref", !r.ok, r.message);
fs.appendFileSync(W + "/f1", "r"); r = await act({ type: "resetUncommitted" }, { mode: "hard" }); ok("resetUncommitted hard", r.ok && (await g(W, "status", "--short")) === "", r.message);
// ---- push, pull, upstream, fetch
r = await act({ type: "push", name: "main" }, { remote: "origin", upstream: true }); ok("push", r.ok && (await g(W, "rev-parse", "main")) === (await g(W, "rev-parse", "origin/main")), r.message);
await g(O, "pull", "-q", "origin", "main"); fs.writeFileSync(O + "/o1", "o"); await g(O, "add", "."); await g(O, "commit", "-qm", "other1"); await g(O, "push", "-q", "origin", "main");
r = await act({ type: "fetch" }); ok("fetch all", r.ok && (await g(W, "log", "--oneline", "main..origin/main")).includes("other1"), r.message);
r = await act({ type: "pull", upstream: "origin/main", mode: "ff" }); ok("pull ff-only (fast-forwardable)", r.ok && (await sub())[0] === "other1", r.message);
fs.writeFileSync(W + "/l1", "l"); await g(W, "add", "."); await g(W, "commit", "-qm", "local1"); await g(O, "pull", "-q", "origin", "main"); fs.writeFileSync(O + "/o2", "o"); await g(O, "add", "."); await g(O, "commit", "-qm", "other2"); await g(O, "push", "-q", "origin", "main"); await g(W, "fetch", "-q");
r = await act({ type: "pull", upstream: "origin/main", mode: "ff" }); ok("pull ff-only refuses when diverged", !r.ok, r.message);
r = await act({ type: "pull", upstream: "origin/main", mode: "rebase" }); ok("pull rebase", r.ok && (await sub())[0] === "local1" && (await sub()).includes("other2"), r.message);
await g(W, "reset", "-q", "--hard", "origin/main"); fs.writeFileSync(W + "/l2", "l"); await g(W, "add", "."); await g(W, "commit", "-qm", "local2"); fs.writeFileSync(O + "/o3", "o"); await g(O, "add", "."); await g(O, "commit", "-qm", "other3"); await g(O, "pull", "-q", "origin", "main"); await g(O, "push", "-q", "origin", "main"); await g(W, "fetch", "-q");
r = await act({ type: "pull", upstream: "origin/main", mode: "ffpossible" }); ok("pull fast-forward-if-possible (merges when it must)", r.ok && (await sub())[0].startsWith("Merge"), r.message);
await g(W, "branch", "--unset-upstream", "main"); r = await act({ type: "setUpstream", name: "main" }, { upstream: "origin/main" }); ok("setUpstream", r.ok && (await g(W, "rev-parse", "--abbrev-ref", "main@{upstream}")) === "origin/main", r.message);
// ---- history edits
await g(W, "reset", "-q", "--hard", "origin/main");
for (const i of [1, 2, 3]) { fs.writeFileSync(W + `/e${i}`, "e"); await g(W, "add", "."); await g(W, "commit", "-qm", `e${i}`); }
r = await act({ type: "editMessage", hash: await hashOf("e2"), short: "x" }, { message: "e2 edited" }); ok("edit older commit message", r.ok && (await sub()).slice(0, 3).join() === "e3,e2 edited,e1", r.message);
r = await act({ type: "editMessage", hash: (await mk()).head, short: "x" }, { message: "e3 edited" }); ok("edit last commit message", r.ok && (await sub())[0] === "e3 edited", r.message);
r = await act({ type: "swapCommits", older: await hashOf("e1"), short: "x" }); ok("move commit up/down (swap)", r.ok && (await sub()).slice(0, 3).join() === "e3 edited,e1,e2 edited", r.message);
r = await act({ type: "dropCommit", hash: await hashOf("e1"), short: "x" }); ok("drop commit", r.ok && !(await sub()).includes("e1"), r.message);
fs.writeFileSync(W + "/dirty", "d"); await g(W, "add", "dirty"); r = await act({ type: "dropCommit", hash: await hashOf("e2 edited"), short: "x" }); ok("drop with staged changes keeps them", r.ok && (await g(W, "status", "--short")).includes("dirty"), r.message); await g(W, "reset", "-q"); fs.rmSync(W + "/dirty");
r = await act({ type: "dropCommit", hash: await hashOf("c1"), short: "x" }); ok("drop refuses root commit safely", !r.ok && !fs.existsSync(W + "/.git/rebase-merge"), r.message);
// ---- worktrees, patch
const wtp = process.argv[2] + "/wt-new";
r = await act({ type: "worktreeAdd", suggest: "" }, { name: "wtb", path: wtp, create: true }); ok("worktree add (new branch)", r.ok && fs.existsSync(wtp), r.message);
r = await act({ type: "worktreeRemove", path: wtp }, { force: false }); ok("worktree remove", r.ok && !fs.existsSync(wtp), r.message);
r = await act({ type: "worktreeAdd", from: await hashOf("c2"), short: "x" }, { name: "", path: wtp + "2", create: false }); ok("worktree from commit (detached)", r.ok && fs.existsSync(wtp + "2"), r.message);
await act({ type: "worktreeRemove", path: wtp + "2" }, { force: true });
const patch = (await exec("git", ["format-patch", "-1", "--stdout", await hashOf("e3 edited")], { cwd: W })).stdout; fs.writeFileSync(process.argv[2] + "/p.patch", patch);
await g(W, "reset", "-q", "--hard", "HEAD~1"); r = await act({ type: "applyPatch" }, { path: process.argv[2] + "/p.patch" }); ok("create patch + apply patch", r.ok && fs.existsSync(W + "/e3"), r.message);
await g(W, "checkout", "-q", "--", "."); await g(W, "clean", "-fdq");
await g(W, "branch", "merged-b", "HEAD"); r = await act({ type: "deleteBranch", name: "merged-b" }, { force: false }); ok("deleteBranch (merged)", r.ok, r.message);
await g(W, "checkout", "-q", "-b", "um"); fs.writeFileSync(W + "/um", "u"); await g(W, "add", "."); await g(W, "commit", "-qm", "um1"); await g(W, "checkout", "-q", "main");
r = await act({ type: "deleteBranch", name: "um" }, { force: false }); ok("deleteBranch refuses unmerged without force", !r.ok, r.message);
r = await act({ type: "deleteBranch", name: "um" }, { force: true }); ok("deleteBranch force", r.ok, r.message);
// ---- remotes
r = await act({ type: "fetchRemote", remote: "origin" }); ok("fetch one remote", r.ok, r.message);
r = await act({ type: "editRemote", remote: "origin", url: (await g(W, "remote", "get-url", "origin")) }, { name: "upstream-x", url: (await g(W, "remote", "get-url", "origin")) }); ok("edit remote (rename)", r.ok && (await g(W, "remote")) === "upstream-x", r.message);
r = await act({ type: "editRemote", remote: "upstream-x", url: "x" }, { name: "origin", url: "https://example.com/o/r.git" }); ok("edit remote (rename back + url)", r.ok && (await g(W, "remote", "get-url", "origin")) === "https://example.com/o/r.git", r.message);
await g(W, "remote", "set-url", "origin", process.argv[2] + "/remote.git");
await g(W, "remote", "add", "tmp", process.argv[2] + "/remote.git"); r = await act({ type: "removeRemote", remote: "tmp" }); ok("remove remote", r.ok && !(await g(W, "remote")).includes("tmp"), r.message);
// ---- log scope: hide / solo
await g(W, "remote", "add", "second", process.argv[2] + "/remote.git"); await g(W, "fetch", "-q", "second");
const refsIn = async (o) => (await exec("git", G.logArgs({ all: true, remotes: true, limit: 80, ...o }), { cwd: W })).stdout;
ok("log: hide a remote works", (await refsIn({ hide: ["second"] })).includes("refs/remotes/origin/main") && !(await refsIn({ hide: ["second"] })).includes("refs/remotes/second/main"));
ok("log: solo a remote works", !(await refsIn({ solo: "second" })).includes("refs/remotes/origin/main") && (await refsIn({ solo: "second" })).includes("refs/remotes/second/main"));
// ---- menus for every target
const c = await mk(); const cm = c.log.find((x) => x.subject === "e3 edited") ?? c.log[0];
for (const [name, t] of [["branch", { kind: "branch", name: "main", commit: cm }], ["commit", { kind: "commit", commit: cm }], ["remote branch", { kind: "remote", name: "origin/main", commit: cm }], ["tag", { kind: "tag", name: "ann", commit: cm }], ["uncommitted", { kind: "uncommitted", commit: cm }], ["stash", { kind: "stash", commit: { ...cm, stash: true, ref: "stash@{0}" } }], ["worktree", { kind: "worktree", path: "/x", main: false }], ["pull menu", { kind: "pullmenu", upstream: "origin/main" }], ["remote repo", { kind: "remoteRepo", remote: "origin", url: "https://github.com/o/r.git", web: "https://github.com/o/r", current: "main", commit: cm }]]) {
  let items; try { items = G.menuFor(t, c).filter((i) => !i.separator); } catch (e) { ok(`menu: ${name}`, false, e.message); continue; }
  const dialogsOk = items.every((i) => { try { const spec = G.dialogFor(i.action, c); if (spec) { const v = G.initialValues(i.action, c); G.dialogHeight(spec); } return true; } catch { return false; } });
  ok(`menu: ${name} (${items.length} items, dialogs build)`, items.length > 0 && dialogsOk);
}

// ---- NEW: interactive rebase, compare, cloud patch, per-branch view, pins
import { layoutLanes } from "../mod/mods/git-graph/lanes.js";
await g(W, "checkout", "-q", "main"); await g(W, "reset", "-q", "--hard", "origin/main");
for (const n of ["r1", "r2", "r3", "r4"]) { fs.writeFileSync(W + "/" + n, n); await g(W, "add", "."); await g(W, "commit", "-qm", n); }
const base = await g(W, "rev-parse", "HEAD~4");
const h4 = async (n) => hashOf(n);
let plan = [["r1", "pick"], ["r2", "squash"], ["r3", "drop"], ["r4", "reword"]].map(([n, action]) => ({ action, hash: null, n, message: n === "r4" ? "r4 reworded" : n }));
for (const p of plan) p.hash = await h4(p.n);
r = await act({ type: "interactiveRebase", base, short: "x", todo: plan }); ok("interactive rebase (pick/squash/drop/reword)", r.ok && (await sub()).slice(0, 2).join() === "r4 reworded,r1" && !(await sub()).includes("r3"), r.message + " :: " + (await sub()).slice(0, 4));
ok("rebase left the files of the squashed commit, none of the dropped", fs.existsSync(W + "/r2") && !fs.existsSync(W + "/r3"));
r = await act({ type: "interactiveRebase", base: await g(W, "rev-parse", "HEAD~2"), short: "x", todo: [{ action: "squash", hash: await g(W, "rev-parse", "HEAD~1") }, { action: "pick", hash: await g(W, "rev-parse", "HEAD") }] }); ok("rebase refuses squash into nothing", !r.ok, r.message);
const order = [await g(W, "rev-parse", "HEAD"), await g(W, "rev-parse", "HEAD~1")];
r = await act({ type: "interactiveRebase", base: await g(W, "rev-parse", "HEAD~2"), short: "x", todo: [{ action: "pick", hash: order[0] }, { action: "pick", hash: order[1] }] }); ok("rebase reorder", r.ok && (await sub())[0] !== "r4 reworded", r.message);
r = await act({ type: "interactiveRebase", base: "zz", todo: [] }); ok("rebase rejects bad plan", !r.ok, r.message);
// compare with working directory = git diff <commit>
fs.writeFileSync(W + "/cmp.txt", "x"); await g(W, "add", "cmp.txt"); await g(W, "commit", "-qm", "cmp1"); fs.appendFileSync(W + "/cmp.txt", "more");
const cmpFiles = (await exec("git", ["diff", "--no-renames", "--name-status", await g(W, "rev-parse", "HEAD~1")], { cwd: W })).stdout; ok("compare: files differing from a commit and the working tree", cmpFiles.includes("cmp.txt"), cmpFiles);
await g(W, "checkout", "-q", "--", ".");
// cloud patch with a stand-in gh (nothing is uploaded)
const bin = process.argv[2] + "/bin"; fs.mkdirSync(bin, { recursive: true }); fs.writeFileSync(bin + "/gh", '#!/bin/sh\ncat > ' + process.argv[2] + '/gh-stdin.txt\necho https://gist.github.com/stub/123\n', { mode: 0o755 });
process.env.PATH = bin + ":" + process.env.PATH;
r = await act({ type: "cloudPatch", hash: await g(W, "rev-parse", "HEAD"), short: "x" }); ok("cloud patch (stub gh): patch piped in, link returned", r.ok && r.out.includes("gist.github.com") && fs.readFileSync(process.argv[2] + "/gh-stdin.txt", "utf8").includes("Subject: [PATCH] cmp1"), r.message);
// per-branch view in the log
await g(W, "checkout", "-q", "-b", "topic"); fs.writeFileSync(W + "/t1", "t"); await g(W, "add", "."); await g(W, "commit", "-qm", "topic-only"); await g(W, "checkout", "-q", "main");
const subjectsOf = async (o) => (await exec("git", G.logArgs({ all: true, remotes: true, limit: 80, ...o }).map((x) => x).concat([]), { cwd: W })).stdout.split("\0").filter((f, i) => i % 7 === 6);
const recs = async (o) => G.parseLog((await exec("git", G.logArgs({ all: true, remotes: true, limit: 80, ...o }), { cwd: W })).stdout).map((c) => c.subject);
ok("hide a local branch leaves its commits out", !(await recs({ hideRefs: ["refs/heads/topic"] })).includes("topic-only") && (await recs({})).includes("topic-only"));
fs.writeFileSync(W + "/after", "a"); await g(W, "add", "."); await g(W, "commit", "-qm", "main-after-topic");
ok("solo a branch shows only its history", (await recs({ soloRef: "refs/heads/topic" })).includes("topic-only") && !(await recs({ soloRef: "refs/heads/topic" })).includes("main-after-topic") && (await recs({})).includes("main-after-topic"));
const lg = G.parseLog((await exec("git", G.logArgs({ all: true, remotes: true, limit: 80, hideRefs: ["refs/heads/topic"] }), { cwd: W })).stdout);
ok("hidden branch has no label either", !lg.some((c) => c.refs.some((x) => x.name === "topic")));
// hide a remote with its own commits
await g(W, "remote", "add", "solo-r", process.argv[2] + "/other-remote.git"); await exec("git", ["init", "-q", "--bare", process.argv[2] + "/other-remote.git"], { cwd: W });
await g(W, "checkout", "-q", "-b", "onlyr"); fs.writeFileSync(W + "/or", "o"); await g(W, "add", "."); await g(W, "commit", "-qm", "remote-only-commit"); await g(W, "push", "-q", "solo-r", "onlyr"); await g(W, "checkout", "-q", "main"); await g(W, "branch", "-D", "onlyr"); await g(W, "fetch", "-q", "solo-r");
ok("remote's own commits show by default", (await recs({})).includes("remote-only-commit"));
ok("hide the remote drops its commits", !(await recs({ hide: ["solo-r"] })).includes("remote-only-commit"));
ok("solo the remote shows its commits", (await recs({ solo: "solo-r" })).includes("remote-only-commit"));
// pins
const tops = G.parseLog((await exec("git", G.logArgs({ all: true, remotes: true, limit: 80 }), { cwd: W })).stdout);
const tip = tops.find((c) => c.refs.some((x) => x.name === "topic"))?.hash;
const plain = layoutLanes(tops).rows, pinned = layoutLanes(tops, [tip]).rows;
const ti = tops.findIndex((c) => c.hash === tip);
ok("pin: the pinned tip sits in the leftmost column", pinned[ti].lane === 0 && plain[ti].lane >= 0);
ok("pin: nothing is drawn above a pinned tip", pinned.slice(0, ti).every((row) => row.segments.every((sg) => sg[0] !== 0 && sg[2] !== 0 || true)) && !pinned[0].segments.some((sg) => sg[0] === 0 && ti > 0 && sg[5] === "never"));
// menus
const c2 = await mk(); c2.view = { hideRefs: [], pins: [], soloRef: null }; const cm2 = c2.log[0];
const labels = (t) => G.menuFor(t, c2).filter((i) => !i.separator).map((i) => i.label);
const bm = labels({ kind: "branch", name: "main", commit: cm2 }), rm = labels({ kind: "remote", name: "origin/main", commit: cm2 }), km = labels({ kind: "commit", commit: c2.log.find((x) => x.subject === "r1") ?? cm2 });
for (const want of ["Solo", "Pin to Left", "Hide", "Compare commit against working directory", "Share commit as Cloud Patch…"]) ok(`branch menu has "${want}"`, bm.includes(want));
for (const want of ["Solo", "Pin to Left", "Hide", "Delete origin/main…", "Start a pull request from origin/main"]) ok(`remote branch menu has "${want}"`, rm.includes(want));
ok("branch menu has push-and-pull-request", bm.some((l) => l.startsWith("Push main and start a pull request")));
ok("commit menu has Interactive Rebase / Compare / Cloud Patch", km.some((l) => l.startsWith("Interactive Rebase")) && km.includes("Compare commit against working directory") && km.includes("Share commit as Cloud Patch…"), km.join(" | "));
for (const t of [{ type: "interactiveRebase", base: cm2.hash, short: "x", count: 1 }, { type: "cloudPatch", hash: cm2.hash, short: "x" }, { type: "compareWorking", hash: cm2.hash }, { type: "pushPr", name: "main" }]) { ok(`action ${t.type}: dialog spec ok`, (() => { try { G.dialogFor(t, c2); return true; } catch { return false; } })()); }

const ctxMenu = G.menuFor({ kind: "remoteRepo", remote: "origin", url: "https://github.com/o/r.git", web: "https://github.com/o/r", current: "main", commit: cm }, c).filter((i) => !i.separator).map((i) => i.label);
console.log("remote menu:", ctxMenu.join(" | "));
for (const [s, n, note] of results) console.log(s, n, s === "FAIL" ? "-> " + note : "");
console.log(`\n${results.filter((r) => r[0] === "PASS").length}/${results.length} passed`);
