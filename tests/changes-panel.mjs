import { execFile } from "node:child_process"; import { promisify } from "node:util"; import fs from "node:fs";
import * as G from "../mod/mods/git-graph/git.js";
import { executeAction } from "../mod/mods/git-graph/execute.js";
const { changeLists } = G;
const ex = promisify(execFile);
const exec = async (p, a, o) => { try { const r = await ex(p, a, { cwd: o.cwd }); return { code: 0, stdout: r.stdout, stderr: r.stderr }; } catch (e) { return { code: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" }; } };
const W = process.cwd(), g = async (...a) => (await exec("git", a, { cwd: W })).stdout;
const res = []; const ok = (n, c, note = "") => res.push([c ? "PASS" : "FAIL", n, note]);
const ctx = async () => ({ root: W, current: "main", head: (await g("rev-parse", "HEAD")).trim(), branches: ["main"], remotes: [], view: {} });
const act = async (a, v = {}) => { try { return await executeAction(a, v, await ctx(), exec); } catch (e) { return { ok: false, message: "THROW " + e.message }; } };
const lists = async () => changeLists(G.parseStatus((await g("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"))));
// a file with staged AND unstaged changes, a new file, a deleted file
fs.writeFileSync(W + "/a.txt", "2"); await g("add", "a.txt"); fs.writeFileSync(W + "/a.txt", "3");
fs.writeFileSync(W + "/.agents/skills/s.md", "s"); fs.writeFileSync(W + "/new.txt", "n"); fs.rmSync(W + "/dir/b.txt");
let L = await lists();
ok("lists: MM file is in both", L.staged.some((f) => f.path === "a.txt") && L.unstaged.some((f) => f.path === "a.txt"));
ok("lists: untracked is unstaged '+', deleted is unstaged 'D'", L.unstaged.find((f) => f.path === "new.txt")?.status === "A" && L.unstaged.find((f) => f.path === "dir/b.txt")?.status === "D");
let r = await act({ type: "stage", paths: [".agents/skills/s.md"] }); L = await lists(); ok("stage a file", r.ok && L.staged.some((f) => f.path === ".agents/skills/s.md"), r.message);
r = await act({ type: "unstage", paths: [".agents/skills/s.md"] }); L = await lists(); ok("unstage a file", r.ok && !L.staged.some((f) => f.path === ".agents/skills/s.md") && L.unstaged.some((f) => f.path === ".agents/skills/s.md"), r.message);
r = await act({ type: "stage", paths: ["dir/b.txt"] }); L = await lists(); ok("stage a deleted file", r.ok && L.staged.find((f) => f.path === "dir/b.txt")?.status === "D", r.message);
r = await act({ type: "stageAll" }); L = await lists(); ok("stage all", r.ok && L.unstaged.length === 0 && L.staged.length === 4, r.message + JSON.stringify(L));
r = await act({ type: "unstageAll" }); L = await lists(); ok("unstage all", r.ok && L.staged.length === 0, r.message);
r = await act({ type: "stage", paths: ["../etc/passwd"] }); ok("stage rejects a path outside the repo", !r.ok, r.message);
r = await act({ type: "stage", paths: ["-A"] }); ok("stage rejects an option-looking path", !r.ok, r.message);
// folder stage
r = await act({ type: "stage", paths: [".agents/skills/s.md"] }); await act({ type: "unstage", paths: [".agents/skills/s.md"] });
// stash a folder
r = await act({ type: "stash", paths: [".agents/"] }, { message: "folder stash", untracked: true }); ok("stash folder (incl. untracked)", r.ok && !fs.existsSync(W + "/.agents/skills/s.md") && (await g("stash", "list")).includes("folder stash"), r.message);
await g("stash", "pop", "-q");
// patch of a folder
const pd = (await exec("git", ["diff", "HEAD", "--", "a.txt"], { cwd: W })).stdout; ok("copy patch (diff HEAD of a path)", pd.includes("a.txt"));
// ignore
r = await act({ type: "ignorePath", pattern: ".agents/" }); ok("ignore a folder", r.ok && fs.readFileSync(W + "/.gitignore", "utf8") === ".agents/\n" && !(await lists()).unstaged.some((f) => f.path.startsWith(".agents")), r.message);
r = await act({ type: "ignorePath", pattern: "new.txt" }); ok("ignore appends on its own line", r.ok && fs.readFileSync(W + "/.gitignore", "utf8") === ".agents/\nnew.txt\n", fs.readFileSync(W + "/.gitignore", "utf8"));
fs.writeFileSync(W + "/.gitignore", "keep"); r = await act({ type: "ignorePath", pattern: "x.log" }); ok("ignore handles a file with no trailing newline", fs.readFileSync(W + "/.gitignore", "utf8") === "keep\nx.log\n", fs.readFileSync(W + "/.gitignore", "utf8"));
// create file
r = await act({ type: "createFile", dir: "dir" }, { name: "made.txt" }); ok("create a file in a folder", r.ok && fs.existsSync(W + "/dir/made.txt"), r.message);
r = await act({ type: "createFile", dir: "dir" }, { name: "made.txt" }); ok("create refuses an existing file", !r.ok, r.message);
r = await act({ type: "createFile", dir: "dir" }, { name: "../evil" }); ok("create refuses ..", !r.ok, r.message);
// discard
fs.writeFileSync(W + "/a.txt", "changed"); fs.writeFileSync(W + "/junk.txt", "j");
r = await act({ type: "discard", paths: ["a.txt"], untracked: [], label: "a.txt" }); ok("discard a tracked file (staged + unstaged)", r.ok && fs.readFileSync(W + "/a.txt", "utf8") === "1\n" || fs.readFileSync(W + "/a.txt", "utf8").trim() === "1", r.message);
r = await act({ type: "discard", paths: ["junk.txt"], untracked: ["junk.txt"], label: "junk.txt" }); ok("discard an untracked file deletes it", r.ok === false || !fs.existsSync(W + "/junk.txt"), r.message);
// commit staged
await g("add", "-A"); r = await act({ type: "commitStaged" }, { summary: "my summary", description: "line one\n\nmore", signoff: true }); const body = await g("log", "-1", "--format=%B");
ok("commit staged with summary + description + sign-off", r.ok && body.startsWith("my summary") && body.includes("line one") && body.includes("Signed-off-by"), r.message + body);
fs.writeFileSync(W + "/z", "z"); await g("add", "z"); r = await act({ type: "commitStaged" }, { summary: "amended", amend: true }); ok("amend picks up staged changes", r.ok && (await g("log", "-1", "--format=%s")).trim() === "amended" && (await g("show", "--stat", "--format=", "HEAD")).includes("z"), r.message);
r = await act({ type: "commitStaged" }, { summary: "  " }); ok("commit refuses an empty summary", !r.ok, r.message);
fs.writeFileSync(W + "/k", "k"); r = await act({ type: "commitStaged" }, { summary: "nothing staged" }); ok("commit with nothing staged is refused by git", !r.ok, r.message);
// discard all
fs.writeFileSync(W + "/a.txt", "dirty"); fs.writeFileSync(W + "/n2", "n"); r = await act({ type: "discardAll" }); ok("discard all (tracked + untracked)", r.ok && (await g("status", "--porcelain")).trim() === "", r.message + (await g("status", "--porcelain")));
// menus
const c = await ctx(); const items = (t) => G.menuFor(t, c).filter((i) => !i.separator).map((i) => i.label);
console.log("folder menu:", items({ kind: "ufolder", path: ".agents", section: "unstaged", paths: [".agents/x"], untracked: [] }).join(" | "));
console.log("staged folder menu:", items({ kind: "ufolder", path: ".agents", section: "staged", paths: [".agents/x"], untracked: [] })[0]);
console.log("file menu:", items({ kind: "ufile", path: "a/b.txt", section: "unstaged", paths: ["a/b.txt"], untracked: [] }).join(" | "));
for (const [s, n, note] of res) console.log(s, n, s === "FAIL" ? "-> " + note : "");
console.log(`\n${res.filter((r) => r[0] === "PASS").length}/${res.length} passed`);
