// Action execution is separate from the UI so context checks can be tested
// against disposable repositories. exec has Herdr's (program, argv, options) shape.
import { READ, commandsFor, gitError } from "./git.js";

export async function executeAction(action, values, ctx, exec) {
  const git = (args) => exec("git", args, { cwd: ctx.root, on: ctx.on });
  const commands = commandsFor(action, values, ctx);
  // A dialog/menu describes this snapshot, not whatever HEAD happens to be
  // when the user confirms it. Fetch does not operate on the current branch.
  if (action.type !== "fetch") {
    const head = await git([...READ, "rev-parse", "--verify", "-q", "HEAD"]);
    const branch = await git([...READ, "symbolic-ref", "-q", "--short", "HEAD"]);
    // Exit 1 means unborn HEAD or detached HEAD, respectively. Other failures
    // are not empty states and must not authorize a mutation.
    if (![0, 1].includes(head.code) || ![0, 1].includes(branch.code)) {
      return { ok: false, message: "Cannot verify the repository state. Close this action and refresh the graph." };
    }
    const actualHead = head.code === 0 ? head.stdout.trim() : null;
    const actualBranch = branch.code === 0 ? branch.stdout.trim() : null;
    if (actualHead !== ctx.head || actualBranch !== ctx.current) {
      return { ok: false, stale: true, message: "The repository's branch or HEAD changed. Close this action, refresh the graph, and review it again." };
    }
  }
  // A stash is named by its position, which moves when another is made or dropped: it must still be the one shown.
  if (action.type.startsWith("stash") && action.hash) {
    const at = await git([...READ, "rev-parse", "--verify", "-q", action.ref]);
    if (at.code !== 0 || at.stdout.trim() !== action.hash) return { ok: false, stale: true, message: "The stash list changed. Close this action, refresh the graph, and pick the stash again." };
  }
  // Staging everything would mark unresolved conflicts resolved and commit their markers.
  if (action.type === "commit" && values.all) {
    const unmerged = await git([...READ, "ls-files", "--unmerged"]);
    if (unmerged.code !== 0 || unmerged.stdout.trim()) {
      return { ok: false, message: "There are unresolved merge conflicts. Resolve them first, or untick \"Stage every change\" to let git decide." };
    }
  }
  // Git has no transaction spanning these commands and other terminals. This
  // preflight detects an already changed context; it cannot lock out future edits.
  // These rewrite history: the commit must be on the checked-out branch.
  const target = action.type === "swapCommits" ? action.older : action.type === "interactiveRebase" ? action.base : ["editMessage", "dropCommit"].includes(action.type) && action.hash !== ctx.head ? action.hash : null;
  if (target) {
    const anc = await git(["merge-base", "--is-ancestor", target, "HEAD"]);
    if (anc.code !== 0) return { ok: false, stale: true, message: "That commit isn't on the checked-out branch any more. Close this action, refresh the graph, and try again." };
  }
  // A command is an argument list, or { args, env, abortOnFail }: a rebase that fails is undone, not left half-done.
  let out = "";
  for (const c of commands) {
    const args = Array.isArray(c) ? c : c.args;
    // { sh }: a pipeline (a patch piped to gh); its text only ever holds a checked commit id.
    if (c.sh) {
      const r = c.env ? await exec("env", [...Object.entries(c.env).map(([k, v]) => `${k}=${v}`), "sh", "-c", c.sh], { cwd: ctx.root, on: ctx.on }) : await exec("sh", ["-c", c.sh], { cwd: ctx.root, on: ctx.on });
      if (r.code !== 0) return { ok: false, message: gitError(r) };
      out = r.stdout;
      continue;
    }
    const result = c.env ? await exec("env", [...Object.entries(c.env).map(([k, v]) => `${k}=${v}`), "git", ...args], { cwd: ctx.root, on: ctx.on }) : await git(args);
    if (result.code !== 0) {
      if (c.abortOnFail) await git(["rebase", "--abort"]);
      let message = gitError(result);
      if (c.abortWith) {
        const conflict = /conflict/i.test(`${result.stdout}${result.stderr}`);
        await git(c.abortWith);
        if (conflict) message += "\n\nThere were conflicts, so it was undone: nothing changed.";
      }
      return { ok: false, message };
    }
  }
  return { ok: true, out };
}
