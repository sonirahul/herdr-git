# Git for Herdr

A complete Git panel for the [Herdr](https://herdr.dev) desktop app, built as a mod. It follows the repository of the
terminal you are in, and has what you would expect from a Git client without leaving Herdr.

**Install in one line, on any machine that has Herdr:**

```sh
git clone https://github.com/sonirahul/herdr-git.git && cd herdr-git && python3 scripts/install.py install --button
```

(The repository is private: on the other machine, sign in to GitHub first, for example with `gh auth login`.)

Then switch to the new layout (`herdr-app do layout.switch '{"name":"main-git"}'`, or `ctrl-shift-l`) and click **Git** in the
tab bar. No GitHub access there? Copy this folder (or the zip) to the other laptop and run the same install command.

## What you get

**Four columns that fit your screen.** Refs (local, remote, tags, stashes, worktrees), the commit graph, Before / After,
and details. First load shows Refs and Graph. Pick a commit and the left two fold into thin strips (with an arrow to open
them again) while Before / After and Details take the room. Pick the same commit again to go back. Open all four whenever
you like, even on a small screen: columns shrink instead of refusing. Every strip can be dragged to resize.

**The graph** with coloured lanes, branch / tag / remote labels, stashes as nodes, a search (messages, authors, hashes,
files), and a right-click menu on every commit and branch, close to GitKraken's: checkout, create branch / worktree /
tag, cherry-pick, revert, reset, rebase and merge, edit a commit message, drop or move a commit, **interactive rebase**
(pick / reword / squash / fixup / drop and reorder), push and open a pull request, copy links and patches, hide / solo /
pin a branch. Conflicts are undone automatically, so the repository is never left half-merged.

**Toolbar:** Pull (with a menu: fast-forward if possible / only / rebase), Push (with **force push**, which asks first and
uses `--force-with-lease`), Branch, Stash, Pop, Commit, Worktree, Search.

**Uncommitted changes**, GitKraken style (so the layout built by `--button` replaces Herdr's stock Changes tab): unstaged and staged lists (path or tree), stage / unstage a file, a folder or
everything, discard, ignore, stash a folder, and a commit box with summary, description, amend and options.

**File viewer** around every diff: the whole file with changes marked, or the diff (inline or split, hunks or whole
file, ignoring whitespace, with the exact changed characters highlighted), **blame**, the file's **history**, previous /
next change, wrap, and an overview strip along the scrollbar that shows where every change is.

**Ask AI:** select code in Before / After (drag, double-click a word, triple-click a line), right-click, **Ask AI**: your
question goes straight to a running agent with the file, commit, side, lines and the lines themselves. Copy works the
same way (Cmd+C or right-click). With Claude Code, text you were typing in its input box is set aside and put back.

## Requirements

- Herdr desktop app (built and tested with **0.1.20**), on **macOS**. Not tried on Linux; **not Windows** (it uses `sh` and `perl`).
- A recent `git` (tested with 2.54), `perl`, `sh` (all standard on macOS and Linux). Python 3 for the installer.
- Optional: `gh` (GitHub CLI), only for *Share as Cloud Patch*, which uploads a patch as a secret gist from your account.
- Ask AI uses Herdr's own `hc send`. Not needed for anything else.

## Install, update, remove

```sh
python3 scripts/install.py install            # just the mod: open it as a pane, or add it to your own layout (RECIPE.md)
python3 scripts/install.py install --button   # the mod, plus a layout `main-git` whose tab bar has Git instead of Changes
python3 scripts/install.py install --button --keep-changes   # ... but keep Herdr's own Changes tab too
python3 scripts/install.py status
python3 scripts/install.py uninstall          # removes exactly what install added
```

The installer never overwrites a file it did not create, checks every mod with `herdr-app check`, and rolls back if one
fails. To update, pull and run `install` again. If Herdr's tab bar is built differently from 0.1.20, `--button` says what it
could not find and you add the button by hand with `RECIPE.md` (it takes a minute, and an agent can do it).

`HERDR_APP_HOME` overrides the Herdr folder (default `~/.config/herdr-app`).

## Good to know

- **Ask AI sends straight away, even if you have typed in the agent's input box.** For Claude Code your text is stashed
  (Ctrl+S) and comes back afterwards. For other agents there is nothing to stash, so your text would go with the question.
  Herdr itself would otherwise hold a send for up to a minute while you type; to make that instant everywhere, put
  `draft_wait = 0` in `~/.config/herdr-core/config.toml` (a Herdr setting, applies to all `hc send`).
- Editing history (reword an older commit, drop, move, interactive rebase) rewrites commits: pushed ones need a force push.
- The mod runs `git` in the focused repository and nothing else on its own. It makes no network calls except the ones you
  ask for (fetch, pull, push, a pull request page, a gist).

## Develop

```sh
npm test        # or: node tests/run.mjs   (the checks run against throwaway repositories, nothing else is touched)
```

The mod is plain JavaScript for Herdr's runtime: `mods/git-graph/`. `git.js` holds the git side (arguments, menus, dialogs),
`plan.js` the column layout, `selection.js` text selection and prompts, `diffview.js` / `fileviewer.js` / `changes.js` the panels.

Based on [herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) (MIT). See `NOTICE.md`.
