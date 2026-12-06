// Runs every test: the pure ones, and the ones that drive real git in throwaway repositories (nothing outside a temp
// folder is touched). Exit code is non-zero if any check fails.   usage: node tests/run.mjs
import { execFileSync, spawnSync } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const here = path.dirname(new URL(import.meta.url).pathname), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-git-"));
const git = (cwd, ...a) => execFileSync("git", a, { cwd, stdio: "pipe" }).toString();
const ident = (cwd) => { git(cwd, "config", "user.email", "t@example.com"); git(cwd, "config", "user.name", "Tester"); };
let failed = 0;
const run = (name, file, args = [], cwd = here) => {
  const r = spawnSync("node", [path.join(here, file), ...args], { cwd, encoding: "utf8" });
  const lines = `${r.stdout}${r.stderr}`.split("\n").filter((l) => !l.includes("no such hash table element"));
  const bad = lines.filter((l) => l.startsWith("FAIL") || /Error|SyntaxError/.test(l)), summary = lines.filter((l) => /\d+\/\d+ passed/.test(l));
  const ok = r.status === 0 && !bad.length && summary.length > 0 && summary.every((l) => { const m = /(\d+)\/(\d+) passed/.exec(l); return m[1] === m[2]; });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(28)} ${summary.map((l) => l.trim()).join("  ")}`);
  if (!ok) { failed++; console.log([...bad, ...lines.slice(-6)].join("\n")); }
};
run("selection and Ask AI prompt", "selection.test.mjs");
run("panel layout planner", "plan.test.mjs");
run("file viewer (blame, history, changes)", "viewer.test.mjs");
// git actions: a repo with a bare remote and a second clone
const val = path.join(tmp, "val"); fs.mkdirSync(val); git(val, "init", "-q", "--bare", "remote.git");
git(val, "clone", "-q", "remote.git", "work");
const work = path.join(val, "work"); ident(work);
for (let i = 1; i <= 4; i++) { fs.writeFileSync(path.join(work, `f${i}`), String(i)); git(work, "add", "."); git(work, "commit", "-qm", `c${i}`); }
git(work, "branch", "-M", "main"); git(work, "push", "-qu", "origin", "main");
git(val, "clone", "-q", "remote.git", "other"); ident(path.join(val, "other"));
run("git actions (every operation)", "git-actions.mjs", [val]);
// the uncommitted-changes panel
const cw = path.join(tmp, "cw"); fs.mkdirSync(path.join(cw, ".agents/skills"), { recursive: true }); fs.mkdirSync(path.join(cw, "dir")); git(cw, "init", "-q", "-b", "main"); ident(cw);
fs.writeFileSync(path.join(cw, "a.txt"), "1\n"); fs.writeFileSync(path.join(cw, "dir/b.txt"), "1\n"); git(cw, "add", "."); git(cw, "commit", "-qm", "base");
run("uncommitted changes panel", "changes-panel.mjs", [], cw);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} test file(s) failed` : "\nall tests passed");
process.exit(failed ? 1 : 0);
