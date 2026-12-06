# Git Graph Studio

A full Git client in a Herdr panel. It follows the repository of the terminal you are in and shows the commit graph with
refs beside it, the Before / After diff of any file, and the commit's details; click a file in the working tree and you
stage, commit, stash and rewrite history from the same window. Select code in a diff, right-click, and Ask AI sends it to a
running agent.

![Git Graph Studio](preview.png)

## Before you add it

- **It runs programs**, all through `exec`: `git` (every action, with `--no-optional-locks` for reads), `sh`, `env`, `perl`
  (only to edit an interactive rebase's todo list), `sleep`, `find` (to list repositories in a folder that is not one),
  `hc send` / `hc read` / `hc keys` (only for **Ask AI**, which types your question into an agent's terminal), `gh gist create`
  (only for **Share as Cloud Patch**, after a confirmation), and `open` / `xdg-open` (**Edit in Working Directory**, **Open
  folder**).
- **It makes no network request of its own.** The update check it came with is switched off. `git` reaches the network only
  when you fetch, pull or push; `gh` only for the cloud patch; a pull request opens in your browser.
- **It changes things you ask it to:** the repository (commit, rebase, reset, discard, ...), `.gitignore`, files you create
  from the folder menu, worktrees at paths you type. Destructive actions ask first; force push shows a red warning.
- **It reads files outside its folder:** the focused repository, through `git` and `readTextFile` (new files in the working
  tree). It keeps its own state (column sizes, folds, the view) in Herdr's shared state under `git-graph.*`.

## What you see

The panel is four columns. First load shows the left two; picking a commit adds the right two. A 14 px strip sits beside each
of refs, graph and details: an arrow `‹` / `›` folds or opens that column, and the rest of the strip drags its width.

**Header and toolbar, full width.** Row 1 (42 px): `Git` and a chip with the current branch, refresh at the right.
Row 2 (34 px): `All branches` | `Current` segment and a `Remotes` checkbox. Row 3 (34 px), Herdr-sized buttons with
icons: `Pull` (a split button: the main part pulls, `▾` opens a menu), `Push`, `Branch`, `Stash`, `Pop`, `Commit`,
`Worktree`, then `Search` at the far right. `Pull` and `Push` carry `↓n` / `↑n`; a button that cannot apply is dimmed. Under 900 px
wide the buttons keep only their icon (the name is the tooltip).

**Refs (left, 210 px).** A filter box, then collapsible sections with counts: `Local` (current branch in the accent colour with
a tick, `↑n ↓n` against its upstream), `Remote` (one row per remote with a `⋮` on hover; its branches under it), `Stashes`,
`Tags`, `Worktrees`. A `＋` on Local, Stashes and Worktrees creates one.

**Graph (middle left).** Columns `Graph` | `Description` | `Date` | `Author` | `Commit`. Coloured lanes with curved joins; a
dashed node on top for uncommitted changes; round-cornered labels for branches (a tick on the checked-out one),
remotes (cloud icon) and tags (tag icon); merge commits muted; stashes as dashed nodes with a `stash@{n}` chip.

**Before / After (middle right).** Header: status mark, folder in dim text and file name in bold, `UTF-8`, `×`. A toolbar of
24 px buttons: `Edit` `File` `Diff` | `Blame` `History` | `↑` `↓` | `Hunks` `Full` | `Inline` `Split` | `¶` | wrap. In Split
the labels `Before` (red) and `After` (green) head two halves with line numbers; removed lines on a red tint, added on a
green tint (25 % opacity), the exact changed characters on a stronger tint. A 14 px strip beside the scrollbar marks every
change in red and green along the whole file.

**Details (right, 340 px).** `commit: <9-character hash>` (hover shows `Copy`, click copies), the subject in bold, a description box,
Author, Co-authored, Committer, Date, Parents, then `N files +a −d` and the file list (`M` / `A` / `D`, folder dim, name bold).
For the uncommitted row it becomes the **changes panel**: a red trash button, `N file changes on [branch]`, `A↓Z`, `Path` |
`Tree`, `Unstaged Files (n)` with a green `Stage All Changes`, `Staged Files (n)` with a red `Unstage All Changes`, and below a
draggable grip a `Commit` | stash | patch tab area: `Amend previous commit`, a summary box with a characters-left counter
(72), a description box, `Commit options`, and a wide button (`Type a Message to Commit` until you type).

## How it behaves

- **Columns.** First load: refs + graph. Pick a commit: refs and graph fold into their strips, before / after and details
  open, and the first file's diff shows. Pick the same commit again: back to refs + graph. `×` on Before / After removes it
  and opens refs + graph again; clicking a file reopens it and folds them. Any column can be opened at any width; if the
  window is too small the open columns shrink together (floors 110 / 150 / 200 / 220 px) instead of refusing.
- **Graph.** Click selects. Double-click a label to check it out. Right-click a commit or label for the menu: checkout, create
  branch / worktree / tag, cherry-pick, rebase onto, reset (soft / mixed / hard), revert, edit message, drop, move up / down,
  interactive rebase, copy hash / link / patch, push and open a PR, hide / pin / solo, compare with the working directory.
  `Search` opens a popup that finds commits by message, author, hash or file and jumps to the one you pick.
- **Toolbar.** `Pull` pulls with fast-forward if possible; `▾` offers Fetch all, fast-forward if possible, fast-forward only,
  rebase. `Push` opens a dialog with a `Force push` checkbox: ticking it turns the dialog red with a warning and uses
  `--force-with-lease`. A merge, rebase, cherry-pick, revert or pull that conflicts is undone and says so.
- **Uncommitted changes.** Hover a file for `Stage File` / `Unstage File`; right-click a file or folder for stage, discard, ignore,
  stash, patch, open, create a file. Commit uses what is staged; `Amend` fills the box from the last commit. The commit
  box keeps one draft per repository.
- **File viewer.** `File` shows the whole file with the commit's changes marked; `Diff` the diff. `Blame` gives each line an
  author, age and commit (click to open it); `History` lists the commits that touched the file. `↑` `↓` walk the changes
  (an accent bar marks the current one, a counter `3/12` shows where you are). `Hunks` / `Full` are the context. `Inline` /
  `Split`. `¶` ignores whitespace. Clicking a commit's message or description edits it in place (`Update Message`, `Cancel Amend`).
- **Select and ask.** Drag in the diff to select (a word on double-click, a line on triple-click); Cmd/Ctrl+C copies;
  right-click offers `Copy` and `Ask AI…`. The popup shows the lines and the running agents (the one in your space first,
  with `idle` / `working` / `needs you` / `done`) and a question box; `Ask` or Cmd/Ctrl+Enter sends file, commit, side, lines
  with `+` / `−` markers, and the question. For Claude Code, text already typed in its box is stashed and restored.
- **Agent status colours** appear only in the Ask AI list: working amber, needs you red, others dim.

## Built from

To add the finished mod, copy `mods/git-graph/` into `~/.config/herdr-app/mods/` as it is, then follow "Putting it in the window" below. The sections above say what it does and why, so an agent can rebuild or adapt it from nothing.

`mods/git-graph/`, one mod with several roles chosen by `props().role` in `main.js`: the graph (default), `menu`, `dialog`,
`update` (inert), `settings`, `search`, `rebase`, `ask`. Files: `git.js` (git arguments, parsers, menus and dialogs: pure),
`execute.js` (runs command lists: argument arrays or `{ args, env, abortOnFail, abortWith, sh }`), `act.js`, `menu.js`,
`dialog.js`, `graph.js` (the view), `plan.js` (column widths), `lanes.js` (lane layout, pins), `selection.js` (selection, prompts,
blame and history parsing), `diffview.js` (the diff rows and the overview strip), `fileviewer.js` (header, toolbar, blame,
history), `changes.js` (the changes panel), `search.js`, `rebase.js`, `ask.js`, `repos.js`, `settings.js`, `update.js`,
`copy-message.js`, `icons/` (Lucide, ISC).

Herdr functions: `spaces`, `panes`, `focused`, `layout`, `run`, `exec`, `watchFolder`, `readTextFile`, `theme`, `settings`,
`props`, `shared`, `setShared`, `openOverlay`, `closeOverlay`, `home`, `notify`, `knownAgents`, `updates`, `agents`,
`window`; from `gpui-base`: `v_flex`, `h_flex`, `Scrollbar`, `v_virtual_list`, `VirtualListScrollHandle`, `InputState`,
`Input`, `TextareaState`, `Textarea`. Shared-state keys: `git-graph.panes`, `.changed`, `.reveal`, `.compare`, `.editMsg`,
`.remoteView`, `.fetched`, `.columns`, `.details`, `.depth`, `.tags`.

**Putting it in the window.** The mod is a panel, so give it a place:

1. In a layout you own (or a clone of `main`), append to the stack `panel-body`:
   `{ "id": "graph", "type": "block", "content": { "mod": "git-graph" } }`, and raise the `panel` node's `max` to `4000`.
2. In a clone of the layout's tab bar mod (`sheet-tabs` in 0.1.20), add `"graph"` to the panels it offers, add the button
   `panelButton("graph", "Git", "mods/git-graph/icons/graph.svg")` beside Files, and in its click handler call
   `layout.resize { id: "panel", weight: 1.6 }` when Git opens. To replace the stock Changes tab, drop that button, drop
   `"changes"` from the offered list and remove its block from the stack.
3. `herdr-app check` both mods, then `layout.switch`.

`scripts/install.py install --button` in the repository does exactly this, and `docs/add-to-a-layout.md` spells it out.

## Watch out

- **A virtual list's rows cannot register handlers** (`on_mouse_down`, `on_click`, ...): Herdr throws and the whole list draws
  empty. All pointer handling is on the container, which turns the pointer position plus `scroll offset` into a row.
  Rows therefore have a fixed height, so long lines are cut into several rows when wrapping.
- **`exec` has no environment option:** run `env NAME=value cmd`. `git rebase -i` is driven with `GIT_SEQUENCE_EDITOR`.
- **Never start work during a render.** Selecting, loading and scrolling after a search hit run from a 40 ms timer; doing
  them inside `render` makes Herdr reject the redraw.
- **`InputState` / `TextareaState` are created in `init` or an event handler,** and clicking one does not focus it: call `focus()`.
- **`git status -z` output must not be trimmed** (a leading space is a status letter). Comparing the file list must include
  both status letters, or staging a file looks like "nothing changed".
- **`--exclude` for `--branches` / `--remotes` takes the name without the `refs/heads/` / `refs/remotes/` prefix;** hiding a
  branch also needs `--decorate-refs-exclude` or its label stays.
- **`hc send` holds a send while someone has typed in the agent's box** (`draft_wait`, default 60 s). Claude Code's Ctrl+S
  stashes the typed text and restores it after the next message, but on an empty box it brings an old stash back: press it
  only when the screen shows a draft, and check that the box emptied.
- **Rewriting history** (reword an older commit, drop, move, interactive rebase) is refused for commits off the checked-out
  branch's own line and for any with a merge above them; a failed rebase is aborted.
- **Not built:** syntax colouring, a text preview in the overview strip, anything that needs an AI model beyond Ask AI.
- **Assumes:** Herdr 0.1.20 desktop app; macOS (built and tested there); `git`, `perl`, `sh`; not Windows.

## Done when

- `herdr-app check mods/git-graph` passes and `herdr-app status` shows `"errors": []` with the Git panel open.
- First load shows refs and graph; picking a commit folds them into 14 px strips and shows before / after and details;
  picking it again restores the two columns; opening all four at 700 px wide keeps every column readable.
- Staging a file moves it between `Unstaged` and `Staged` at once; a commit with a summary appears at the top of the graph.
- A rebase or cherry-pick that conflicts leaves the repository exactly as it was.
- In a split diff the changed characters are highlighted, `↓` moves an accent bar to the next change and the counter
  advances, and the strip beside the scrollbar shows a mark for each change.
- Selecting lines and choosing `Ask AI…` delivers a message naming the file, commit, side and lines to the chosen agent.
- `Force push` shows a red warning before it runs and is refused with `--force-with-lease` when the remote moved.
- `node tests/run.mjs` in the repository passes.
