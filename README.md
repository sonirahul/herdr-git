<div align="center">

# Git Graph Studio

**A full Git client inside a [Herdr](https://herdr.dev) panel.** Graph, branches, stashes, worktrees, staging and commit,
a file viewer with blame and history, and **Ask AI** on any code you select.

[![MIT licence](https://img.shields.io/badge/license-MIT-0797ff?style=for-the-badge&labelColor=000000)](LICENSE)
[![Herdr desktop app](https://img.shields.io/badge/Herdr-desktop%20app%200.1.20-e8912a?style=for-the-badge&labelColor=000000)](https://herdr.dev)
[![macOS](https://img.shields.io/badge/macOS-tested-8a8e96?style=for-the-badge&logo=apple&logoColor=white&labelColor=000000)](#requirements)

<img src="assets/screenshots/graph.png" alt="Git Graph Studio: refs on the left, the commit graph, toolbar on top" width="900">

</div>

Think of it as an **open-source, [GitKraken](https://www.gitkraken.com)-style Git client that lives inside Herdr**: the same kind of graph, refs sidebar,
side-by-side diffs and right-click history editing, free, MIT-licensed and next to your agents. It is an independent project,
inspired by [GitKraken](https://www.gitkraken.com) and not affiliated with or endorsed by Axosoft / GitKraken.

It follows the repository of the terminal you are in, so there is nothing to open or point at a folder: switch space and
the graph switches with you. Everything runs through your own `git`, nothing is uploaded, and every action that can lose
work asks first.

## Install

**With your Herdr agent** (the usual way). Paste this to the agent in the Herdr desktop app:

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/sonirahul/herdr-git/tree/main/mod
```

The agent reads [`mod/RECIPE.md`](mod/RECIPE.md), tells you what the mod runs (it is listed there, and below), copies
`mods/git-graph` into your Herdr, and puts a **Git** button in your tab bar. It is also listed at
[herdr.dev/mods](https://herdr.dev/gallery/?type=mods), where the same line is one click to copy.

**Or by hand**, from a clone of this repository:

```sh
git clone https://github.com/sonirahul/herdr-git.git && cd herdr-git
python3 scripts/install.py install --button
```

Then switch to the new layout (`herdr-app do layout.switch '{"name":"main-git"}'`, or `ctrl-shift-l`) and click **Git**.
`--button` builds a layout `main-git` whose tab bar has **Git** in place of Herdr's own Changes tab (this panel does all
of it; add `--keep-changes` to keep both). Without `--button` only the mod is copied, and you can open it as a pane:
`herdr-app do pane.split '{"direction":"right","mod":"git-graph"}'`.

```sh
python3 scripts/install.py status       # what is installed where
python3 scripts/install.py uninstall    # removes exactly what install added
```

The installer never overwrites a file it did not create, checks every mod with `herdr-app check`, and rolls back if one
fails. Prefer to wire it yourself? [`docs/add-to-a-layout.md`](docs/add-to-a-layout.md).

## What you can do

### See the whole history

<img src="assets/screenshots/graph.png" alt="Commit graph with refs sidebar" width="100%">

<img src="assets/screenshots/menu-local-branch.png" alt="Right-click menu on the checked-out branch: pull, push, reset, revert, edit message, drop, move, tags" width="49%"> <img src="assets/screenshots/menu-remote-branch.png" alt="Right-click menu on a remote branch: merge into main, create worktree, cherry-pick, rebase, delete" width="49%">

- **Coloured lanes** with curved joins, branch / tag / remote labels, merge commits muted, stashes as dashed nodes.
- **Refs on the left:** local branches (with `↑ ↓` against upstream), each remote with its branches, stashes, tags and
  worktrees. Double-click a branch to check it out; the `⋮` on a remote fetches, edits, hides or solos it.
- **Search** (top right) finds commits by message, author, hash or file and jumps to the one you pick.
- **Right-click anything** for the full menu: checkout, create branch / tag / worktree, cherry-pick, revert, reset, rebase,
  **edit a commit message**, **drop**, **move up / down**, **interactive rebase** (pick, reword, squash, fixup, drop, reorder),
  copy a link or patch, push and open a pull request, hide / pin / solo a branch, compare with the working directory.
- **Pull** is a split button (fast-forward if possible, fast-forward only, rebase, or fetch all); **Push** has a
  **force push** option that turns the dialog red and uses `--force-with-lease`.
- A merge, rebase, cherry-pick, revert or pull that **conflicts is undone automatically**: the repository is never left half-merged.

### Read every change

<img src="assets/screenshots/diff-split.png" alt="Split diff with the changed characters highlighted, blame, history and the toolbar" width="100%">

<img src="assets/screenshots/diff-hunks.png" alt="The same change as hunks only, split view" width="49%"> <img src="assets/screenshots/diff-inline.png" alt="The same change inline, with the change strip beside the scrollbar" width="49%">

- **Before / After, side by side**, with the exact changed characters highlighted inside each changed line.
- A toolbar around every diff: **Edit** in your editor, **File** (the whole file with changes marked) or **Diff**, **Blame**,
  **History**, **↑ ↓** to walk the changes (with a `3/12` counter), **Hunks** or **Full** file, **Inline** or **Split**,
  ignore whitespace, wrap.
- A **strip beside the scrollbar** marks every change in red and green along the whole file, so a 3,000-line file shows you
  where the edits are before you scroll. It *is* the scrollbar: drag it.
- Click a commit's message or description to **edit it in place**.

### Ask an agent about the code you are looking at

<img src="assets/screenshots/select-copy-ask.png" alt="Selected lines with a Copy and Ask AI menu" width="100%">
<img src="assets/screenshots/ask-ai.png" alt="The Ask AI dialog: the lines, the agent it goes to, and a question box" width="100%">

Drag across code (a word on double-click, a line on triple-click), right-click, and choose **Copy** or **Ask AI…**. The
question goes straight to a running agent in Herdr with the file, commit, side and line numbers, the lines with `+` / `−`
markers, and your question. The agent can read the rest of the commit and file itself. If you have a running Claude Code,
text you were typing in its box is set aside and put back, so your question never mixes with it. Pick the agent when
several are running; **Copy prompt** works with any other tool.

### Stage, commit, stash

<img src="assets/screenshots/commit-panel.png" alt="Unstaged and staged files with the commit panel" width="100%">

Unstaged and staged lists (**Path** or **Tree**), stage or unstage a file, a folder or everything, discard, ignore, stash a
folder, create a patch. Below, a commit box with summary (with a 72-character counter), description, **amend** and options,
plus **Stash** and **Patch** tabs. One draft is kept per repository.

### Fits your screen

Four columns (refs, graph, before / after, details), and **you decide which are open**. First load shows refs and graph;
picking a commit folds them into thin strips and gives the room to Before / After; picking it again brings them back. Open
all four at any width: the columns shrink to fit rather than refusing. Drag any strip to resize; the `×` on Before / After
closes it.

<img src="assets/screenshots/commit-panel.png" alt="Refs and graph folded into thin strips on the left; the file viewer and the changes panel share the window" width="100%">

## Requirements

- The **Herdr desktop app** (built and tested with **0.1.20**) on **macOS**. Not tried on Linux; not Windows (it uses `sh` and `perl`).
- A recent `git` (tested with 2.54), `perl`, `sh`. Python 3 for the installer.
- Optional: `gh` (GitHub CLI), only for *Share as Cloud Patch*, which uploads a patch as a secret gist from your account
  after you confirm. Ask AI uses Herdr's own `hc`, which comes with the app.

## What it runs and what it touches

- Runs `git`, `sh`, `env`, `perl` (only to edit an interactive rebase), `sleep`, `find` (to list repositories in a folder),
  `hc` (Ask AI), `gh` (cloud patch), `open` / `xdg-open` (open a file in your editor).
- **No network request of its own.** `git` reaches the network only when you fetch, pull or push; a pull request opens in
  your browser.
- Changes only what you ask: the repository (commits, rebases, resets, ...), `.gitignore`, files and worktrees you create.
  Rewriting history on commits you already pushed needs a force push, and says so.
- Keeps its own state (column sizes, folds, the view) in Herdr's shared state under `git-graph.*`.

**Ask AI sends instantly, even if you typed in the agent's box.** For Claude Code your text is stashed and restored. For other
agents there is nothing to stash, so your text would go with the question. Herdr itself would otherwise hold a send for up
to a minute while you type; to make it instant everywhere set `draft_wait = 0` in `~/.config/herdr-core/config.toml`.

## Develop

```sh
npm test         # or: node tests/run.mjs. Runs against throwaway repositories; nothing else is touched.
```

The mod is plain JavaScript for Herdr's runtime, in [`mod/mods/git-graph/`](mod/mods/git-graph/). `git.js` holds the git side
(arguments, parsers, menus, dialogs), `plan.js` the column layout, `selection.js` text selection and prompts, and
`diffview.js` / `fileviewer.js` / `changes.js` the panels. [`mod/RECIPE.md`](mod/RECIPE.md) describes what it looks like and
how it behaves in enough detail to rebuild it, including the traps found along the way.

`scripts/make-demo-repo.sh` builds a made-up repository (five authors, branches, merges, tags, a remote, stashes, a worktree and
uncommitted changes) for screenshots, so none of them need to show real work.

## Credits and licence

MIT, see [`LICENSE`](LICENSE). It grew out of [herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) by Rabeeh T A
(MIT): the graph, lanes and the first set of git actions. Everything else was added since. Icons are drawn after
[Lucide](https://lucide.dev) (ISC). See [`NOTICE.md`](NOTICE.md).
