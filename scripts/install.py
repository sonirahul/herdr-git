#!/usr/bin/env python3
"""Install the Git panel (the `git-graph` mod) into a Herdr desktop app, and optionally add a Git button to its tab bar.

  python3 scripts/install.py install [--button]     copy the mod; with --button also build a layout with the Git button
                                                    (it replaces the stock Changes tab: --keep-changes keeps it)
  python3 scripts/install.py uninstall              remove exactly what install added
  python3 scripts/install.py status                 show what is installed where

Environment: HERDR_APP_HOME (default ~/.config/herdr-app).

It only writes `git-graph`, and with --button `<tabs mod>-git` and the layout `main-git`. It never touches a file it did not
install, and checks every mod with `herdr-app check` (rolling back if one fails). Python 3 standard library only.
"""
import argparse, json, os, re, shutil, subprocess, sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MOD = "git-graph"
LAYOUT = "main-git"
SKIP = {"gpui-kit.d.ts", "jsconfig.json"}   # Herdr writes these itself into a mod's folder


def home():
    return Path(os.environ.get("HERDR_APP_HOME", Path.home() / ".config" / "herdr-app"))


def manifest_path(h):
    return h / ".git-graph-install.json"


def say(msg):
    print(f"install: {msg}")


def die(msg):
    print(f"install: {msg}", file=sys.stderr)
    sys.exit(1)


def herdr_version():
    try:
        out = subprocess.run(["herdr-app", "--version"], capture_output=True, text=True, timeout=20).stdout.split()
        return out[-1] if out else "unknown"
    except Exception:
        return "unknown"


def check(path):
    """`herdr-app check <mod folder>`; true when it passes (or herdr-app is not on PATH: then there is nothing to ask)."""
    if shutil.which("herdr-app") is None:
        say("herdr-app is not on PATH: skipping the check")
        return True
    r = subprocess.run(["herdr-app", "check", str(path)], capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        print((r.stdout + r.stderr).strip(), file=sys.stderr)
    return r.returncode == 0


def copy_mod(src, dst, rename=None):
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst, ignore=lambda d, names: [n for n in names if n in SKIP])
    if rename:
        old, new = rename
        for f in dst.rglob("*.js"):
            f.write_text(f.read_text().replace(f"mods/{old}/", f"mods/{new}/"))


def load(h):
    p = manifest_path(h)
    return json.loads(p.read_text()) if p.exists() else {"paths": []}


def owned(manifest, path):
    return str(path) in manifest["paths"]


# ---- the Git button: a copy of the stock tab bar and layout with a Git panel added ---------------------------------

def find(node, node_id):
    if node.get("id") == node_id:
        return node
    for c in node.get("children", []):
        r = find(c, node_id)
        if r:
            return r
    return None


def patch_tabs(js, keep_changes=False):
    """Add a Git button to the tab bar's code, in place of the stock Changes button unless keep_changes. Returns the new text, or raises ValueError naming what it could not find."""
    out = js
    # 1. the panels this tab bar offers
    m = re.search(r'shared\("workspace\.panels"\)\s*\?\?\s*\["files",\s*"changes"\]', out)
    if not m:
        raise ValueError('the list of panels (shared("workspace.panels") ?? ["files", "changes"])')
    offered = f'({m.group(0)})' if keep_changes else f'({m.group(0)}).filter((p) => p !== "changes")'
    out = out[:m.start()] + '[...' + offered + ', "graph"]' + out[m.end():]
    # 2. the button, right after the Changes one
    m = re.search(r'(\n[ \t]*)(\.when\([^\n]*enabled\.includes\("changes"\)[^\n]*panelButton\("changes",[^\n]*\)\)\))', out)
    if not m:
        raise ValueError('the Changes button (panelButton("changes", "Changes", ...))')
    cond = "panelIcons && " if "panelIcons &&" in m.group(2) else ""
    button = f'{m.group(1)}.when({cond}enabled.includes("graph"), el => el.child(panelButton("graph", "Git", "mods/git-graph/icons/graph.svg")))'
    out = (out[:m.end()] + button + out[m.end():]) if keep_changes else (out[:m.start()] + button + out[m.end():])
    # 3. opening Git gives it a share of the window, not a fixed width that could be wider than a small screen
    m = re.search(r'\.on_click\(\(_e, cx\) => this\.choosePanel\(space, on \? null : id, cx\)\)', out)
    if m:
        out = out[:m.start()] + '.on_click((_e, cx) => { this.choosePanel(space, on ? null : id, cx); if (id === "graph" && !on) run("layout.resize", { id: "panel", weight: 1.6 }); })' + out[m.end():]
    # 4. keep room for the extra button when the tab bar decides between labels and icons
    out = out.replace('(enabled.includes("changes") ? 86 : 0);', '(enabled.includes("changes") ? 86 : 0) + (enabled.includes("graph") ? 56 : 0);', 1)
    out = out.replace('enabled.filter(panel => panel === "files" || panel === "changes").length * 32', 'enabled.filter(panel => panel === "files" || panel === "changes" || panel === "graph").length * 32', 1)
    return out


def install_button(h, manifest, version, keep_changes=False):
    layout_path = h / "layouts" / "main.json"
    if not layout_path.exists():
        die(f"no stock layout at {layout_path}: start Herdr once, or add the button by hand (see RECIPE.md)")
    layout = json.loads(layout_path.read_text())
    tabs_node = find(layout, "tabs")
    body = find(layout, "panel-body")
    panel = find(layout, "panel")
    if not (tabs_node and body and panel and tabs_node.get("content", {}).get("mod")):
        die("the stock layout has a different shape than expected: add the button by hand (see RECIPE.md)")
    base = tabs_node["content"]["mod"]
    clone = f"{base}-git"
    src = h / "mods" / base
    if not src.is_dir():
        die(f"the tab bar mod {src} is missing")
    dst = h / "mods" / clone
    layout_dst = h / "layouts" / f"{LAYOUT}.json"
    for p in (dst, layout_dst):
        if p.exists() and not owned(manifest, p):
            die(f"{p} exists and was not installed by this script: nothing was changed")
    copy_mod(src, dst, rename=(base, clone))
    js = dst / "main.js"
    try:
        js.write_text(patch_tabs(js.read_text(), keep_changes))
    except ValueError as e:
        shutil.rmtree(dst)
        die(f"this Herdr's tab bar is built differently (couldn't find {e}): add the button by hand, see RECIPE.md")
    mj = dst / "mod.json"
    meta = json.loads(mj.read_text()) if mj.exists() else {}
    meta["cloned_from"] = {"name": base, "version": version}
    meta["title"] = f"{meta.get('title', base)} (with Git)"
    mj.write_text(json.dumps(meta, indent=2) + "\n")
    # the layout: the clone of the tab bar, a Git panel in the side panel's stack, room for a wide panel
    tabs_node["content"]["mod"] = clone
    if not keep_changes:   # the Git panel does everything the stock Changes panel does
        body["children"] = [c for c in body.get("children", []) if c.get("id") != "changes"]
    body.setdefault("children", []).append({"id": "graph", "type": "block", "content": {"mod": MOD}})
    panel["max"] = max(int(panel.get("max", 900)), 4000)
    layout["cloned_from"] = {"name": "main", "version": version}
    layout_dst.write_text(json.dumps(layout, indent=2) + "\n")
    if not check(dst):
        shutil.rmtree(dst)
        layout_dst.unlink(missing_ok=True)
        die("herdr-app check failed on the tab bar copy: nothing was changed")
    manifest["paths"] += [x for x in (str(dst), str(layout_dst)) if x not in manifest["paths"]]
    say(f"added the Git button: layout `{LAYOUT}` and tab bar `{clone}`")


def cmd_install(args):
    h = home()
    if not h.is_dir():
        die(f"no Herdr app folder at {h}: start Herdr once, or set HERDR_APP_HOME")
    manifest = load(h)
    target = h / "mods" / MOD
    if target.exists() and not owned(manifest, target):
        die(f"{target} exists and was not installed by this script (an older copy?): move it away first, nothing was changed")
    (h / "mods").mkdir(exist_ok=True)
    copy_mod(REPO / "mod" / "mods" / MOD, target)
    if not check(target):
        shutil.rmtree(target)
        die("herdr-app check failed: nothing was changed")
    if str(target) not in manifest["paths"]:
        manifest["paths"].append(str(target))
    say(f"installed the mod at {target}")
    if args.button:
        install_button(h, manifest, herdr_version(), args.keep_changes)
    manifest_path(h).write_text(json.dumps(manifest, indent=2) + "\n")
    print()
    if args.button:
        say(f"switch to it:  herdr-app do layout.switch '{{\"name\":\"{LAYOUT}\"}}'   (or ctrl-shift-l to cycle layouts)")
        say("then click Git in the tab bar.")
    else:
        say("add it to a layout (see RECIPE.md), or open it as a pane next to a terminal:")
        say("  herdr-app do pane.split '{\"direction\":\"right\",\"mod\":\"git-graph\"}'")
        say("or re-run with --button to get a ready-made layout with a Git button.")


def cmd_uninstall(args):
    h = home()
    manifest = load(h)
    if not manifest["paths"]:
        die("nothing recorded: nothing to remove")
    if shutil.which("herdr-app") and subprocess.run(["herdr-app", "status"], capture_output=True, text=True).stdout.find(f'"layout": "{LAYOUT}"') >= 0:
        subprocess.run(["herdr-app", "do", "layout.switch", '{"name":"main"}'], capture_output=True)
    for p in manifest["paths"]:
        path = Path(p)
        if not str(path).startswith(str(h)):
            say(f"skipping an unexpected entry {p}")
            continue
        if path.is_dir():
            shutil.rmtree(path)
        elif path.exists():
            path.unlink()
        say(f"removed {p}")
    manifest_path(h).unlink(missing_ok=True)


def cmd_status(args):
    h = home()
    manifest = load(h)
    print(f"herdr-app home: {h}")
    print("installed:" if manifest["paths"] else "installed: nothing")
    for p in manifest["paths"]:
        print(f"  {p}{'' if Path(p).exists() else '   (missing)'}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    i = sub.add_parser("install")
    i.add_argument("--button", action="store_true", help="also build a layout with a Git button in the tab bar (it replaces the stock Changes tab)")
    i.add_argument("--keep-changes", action="store_true", help="with --button: keep the stock Changes tab beside Git")
    i.set_defaults(fn=cmd_install)
    sub.add_parser("uninstall").set_defaults(fn=cmd_uninstall)
    sub.add_parser("status").set_defaults(fn=cmd_status)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
