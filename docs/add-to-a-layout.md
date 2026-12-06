# Adding Git to Herdr by hand (or by an agent)

Use this if `scripts/install.py install --button` says it could not find something in your tab bar, or if you want the Git
panel in a layout of your own. An agent can follow it: *"Read ~/.config/herdr-app/AGENTS.md, then add the mod at this repository."*

1. **The mod.** Copy `mod/mods/git-graph/` into `~/.config/herdr-app/mods/` (not `gpui-kit.d.ts` or `jsconfig.json`: Herdr writes
   those). Check it: `herdr-app check ~/.config/herdr-app/mods/git-graph`. If a mod called `git-graph` already exists, ask
   before replacing it.

2. **A panel for it.** Herdr's own layouts and mods are read-only, so work on copies you own. In your layout (or a clone of
   `main`: `herdr-app do layout.clone '{"name":"main","as":"main-git"}'`), find the stack with `"id": "panel-body"` and append:

   ```json
   { "id": "graph", "type": "block", "content": { "mod": "git-graph" } }
   ```

   On the node with `"id": "panel"` raise `"max"` to `4000` (the Git panel likes to be wide).

3. **A button.** The layout's `tabs` node names a tab bar mod (in Herdr 0.1.20 it is `sheet-tabs`). Clone it
   (`herdr-app do mod.clone '{"name":"sheet-tabs","as":"sheet-tabs-git"}'`), point the layout's `tabs` node at the clone
   (`"content": { "mod": "sheet-tabs-git" }`), and make three small edits in the clone's `main.js`:

   - add `"graph"` to the panels it offers:
     `const enabled = shared("workspace.panels") ?? ["files", "changes"];` becomes
     `const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "graph"];`
   - add the button right after the Changes one:
     `.when(panelIcons && enabled.includes("graph"), el => el.child(panelButton("graph", "Git", "mods/git-graph/icons/graph.svg")))`
   - optional, but nice: when Git opens, give it a share of the window. In `panelButton`, the click handler
     `this.choosePanel(space, on ? null : id, cx)` becomes
     `{ this.choosePanel(space, on ? null : id, cx); if (id === "graph" && !on) run("layout.resize", { id: "panel", weight: 1.6 }); }`

   To drop the stock Changes tab (the Git panel does all of it): delete the Changes button line, remove `"changes"` from the list in the first edit
   (`.filter((p) => p !== "changes")`), and delete the `"changes"` block from the `panel-body` stack.

   If your tab bar is `tabs` (older Herdr) the same three edits apply; the lines look the same.

4. **Check and switch.** `herdr-app check ~/.config/herdr-app/mods/sheet-tabs-git`, then
   `herdr-app do layout.switch '{"name":"main-git"}'`, and `herdr-app status` should show `"errors": []`.

**Without a button:** open Git as a pane beside a terminal:
`herdr-app do pane.split '{"direction":"right","mod":"git-graph"}'`.

**Going back:** `ctrl-shift-l` switches layout. Delete `layouts/main-git.json`, `mods/sheet-tabs-git/` and `mods/git-graph/`
to remove everything.
