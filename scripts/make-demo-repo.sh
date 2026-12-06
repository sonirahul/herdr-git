#!/usr/bin/env bash
# Builds a small, believable demo repository for screenshots: several authors, feature / fix / hotfix branches, merges,
# tags, a remote (so ahead/behind and remote branches show), stashes, a worktree and uncommitted changes.
# Everything in it is made up. Usage: scripts/make-demo-repo.sh [target-folder]
set -euo pipefail

DEST="${1:-$HOME/development/projects/personal/herdr-demo}"
[ -e "$DEST" ] && { echo "$DEST already exists; remove it first" >&2; exit 1; }
mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"
ORIGIN="$DEST/tideline-origin.git"
REPO="$DEST/tideline"

git init -q --bare -b main "$ORIGIN"
git init -q -b main "$REPO"
cd "$REPO"
git config commit.gpgsign false

MAYA="Maya Chen|maya.chen@tideline.example"
LUIS="Luis Ortega|luis.ortega@tideline.example"
PRIYA="Priya Nair|priya.nair@tideline.example"
TOM="Tom Becker|tom.becker@tideline.example"
SAM="Sam Okafor|sam.okafor@tideline.example"

T=$(date -u -j -f "%Y-%m-%d %H:%M" "2026-10-19 09:00" +%s 2>/dev/null || date -u -d "2026-10-19 09:00" +%s)
tick() { T=$((T + $1 * 3600)); }

# as "<name|email>" command...   runs a command as that person, at the current fake time
as() {
  local who="$1"; shift
  local n="${who%%|*}" e="${who##*|}" d="$T +0000"
  GIT_AUTHOR_NAME="$n" GIT_AUTHOR_EMAIL="$e" GIT_COMMITTER_NAME="$n" GIT_COMMITTER_EMAIL="$e" \
    GIT_AUTHOR_DATE="$d" GIT_COMMITTER_DATE="$d" "$@"
}
# commit <who> <hours later> <subject> [body]
commit() {
  tick "$2"; git add -A
  if [ -n "${4:-}" ]; then as "$1" git commit -q -m "$3" -m "$4"; else as "$1" git commit -q -m "$3"; fi
}
merge() { tick "$2"; as "$1" git merge -q --no-ff --no-edit "$3"; }
tag() { tick 0; as "$1" git tag -a "$2" -m "$2"; }
branch() { git switch -q -c "$1"; }
back() { git switch -q main; }

# ---------------------------------------------------------------- main, first week
cat > README.md <<'EOF'
# tideline

Print a tide table the way a sailor wants to read it.

    tideline plymouth.txt
EOF
cat > package.json <<'EOF'
{
  "name": "tideline",
  "version": "0.1.0",
  "type": "module",
  "bin": { "tideline": "src/cli.js" },
  "scripts": { "test": "node --test" },
  "license": "MIT"
}
EOF
printf 'node_modules/\n.cache/\n' > .gitignore
commit "$MAYA" 0 "Initial commit"

mkdir -p src test docs
cat > src/tides.js <<'EOF'
// Parse a tide table: one line per tide, "2026-11-02 04:12 H 3.41"
export function parseTable(text) {
  return text
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => {
      const [date, time, kind, height] = line.trim().split(/\s+/);
      return { date, time, kind, height: parseFloat(height) };
    });
}

export function highs(tides) {
  return tides.filter((t) => t.kind === "H");
}

export function lows(tides) {
  return tides.filter((t) => t.kind === "L");
}
EOF
commit "$MAYA" 3 "Add the tide table parser" "One tide per line: date, time, H or L, height in metres. Lines starting with # are comments."

cat > src/format.js <<'EOF'
export function formatTide(t) {
  return `${t.date} ${t.time}  ${t.kind === "H" ? "High" : "Low "}  ${t.height} m`;
}

export function formatTable(tides) {
  return tides.map(formatTide).join("\n");
}
EOF
commit "$MAYA" 5 "Add a plain text formatter"

cat > src/cli.js <<'EOF'
#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseTable } from "./tides.js";
import { formatTable } from "./format.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: tideline <table.txt>");
  process.exit(1);
}
console.log(formatTable(parseTable(readFileSync(file, "utf8"))));
EOF
commit "$LUIS" 20 "Add the command line entry point"

cat > test/tides.test.js <<'EOF'
import test from "node:test";
import assert from "node:assert/strict";
import { parseTable, highs } from "../src/tides.js";

const sample = "2026-11-02 04:12 H 3.41\n2026-11-02 10:30 L 0.82\n";

test("parses one tide per line", () => {
  assert.equal(parseTable(sample).length, 2);
});

test("picks out the highs", () => {
  assert.equal(highs(parseTable(sample))[0].height, 3.41);
});
EOF
commit "$MAYA" 4 "Add tests for the parser"
tag "$MAYA" v0.1.0

# ---------------------------------------------------------------- feature/caching (Luis, branched early, never merged)
branch feature/caching
mkdir -p src
cat > src/cache.js <<'EOF'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const DIR = ".cache";

export function readCache(key) {
  const file = `${DIR}/${key}.json`;
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

export function writeCache(key, value) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${DIR}/${key}.json`, JSON.stringify(value));
}
EOF
commit "$LUIS" 22 "Add an on-disk cache for parsed tables"
cat > src/cache.js <<'EOF'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";

const DIR = ".cache";

export function readCache(key, sourceFile) {
  const file = `${DIR}/${key}.json`;
  if (!existsSync(file)) return null;
  // The table changed after the cache was written: ignore the cache.
  if (statSync(sourceFile).mtimeMs > statSync(file).mtimeMs) return null;
  return JSON.parse(readFileSync(file, "utf8"));
}

export function writeCache(key, value) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${DIR}/${key}.json`, JSON.stringify(value));
}
EOF
commit "$LUIS" 3 "Skip the cache when the table file changes"

# ---------------------------------------------------------------- feature/station-search (Priya)
back; branch feature/station-search
cat > src/stations.js <<'EOF'
export const stations = [
  { id: "ply", name: "Plymouth", lat: 50.37, lon: -4.14 },
  { id: "fal", name: "Falmouth", lat: 50.15, lon: -5.06 },
  { id: "dov", name: "Dover", lat: 51.12, lon: 1.31 },
  { id: "ber", name: "Berwick", lat: 55.77, lon: -2.0 },
  { id: "lei", name: "Leith", lat: 55.98, lon: -3.17 },
];
EOF
commit "$PRIYA" 16 "Add a small index of stations"
cat >> src/stations.js <<'EOF'

export function search(query) {
  const q = query.toLowerCase();
  return stations.filter((s) => s.name.toLowerCase().includes(q));
}
EOF
commit "$PRIYA" 6 "Search stations by name"
cat > src/stations.js <<'EOF'
export const stations = [
  { id: "ply", name: "Plymouth", lat: 50.37, lon: -4.14 },
  { id: "fal", name: "Falmouth", lat: 50.15, lon: -5.06 },
  { id: "dov", name: "Dover", lat: 51.12, lon: 1.31 },
  { id: "ber", name: "Berwick", lat: 55.77, lon: -2.0 },
  { id: "lei", name: "Leith", lat: 55.98, lon: -3.17 },
];

export function search(query) {
  const q = query.toLowerCase();
  return stations
    .filter((s) => s.name.toLowerCase().includes(q))
    .sort((a, b) => rank(a, q) - rank(b, q));
}

// Exact matches first, then names that start with the query, then the rest.
function rank(s, q) {
  const name = s.name.toLowerCase();
  return name === q ? 0 : name.startsWith(q) ? 1 : 2;
}
EOF
commit "$PRIYA" 5 "Rank exact matches first" "Searching for \"leith\" used to list Falmouth before Leith because of the order of the index."

# ---------------------------------------------------------------- fix/negative-heights (Luis)
back; branch fix/negative-heights
cat > src/tides.js <<'EOF'
// Parse a tide table: one line per tide, "2026-11-02 04:12 H 3.41"
export function parseTable(text) {
  return text
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => {
      const [date, time, kind, raw] = line.trim().split(/\s+/);
      // Some tables print a real minus sign and a trailing "m".
      const height = parseFloat(raw.replace("−", "-").replace(/m$/, ""));
      return { date, time, kind, height };
    });
}

export function highs(tides) {
  return tides.filter((t) => t.kind === "H");
}

export function lows(tides) {
  return tides.filter((t) => t.kind === "L");
}
EOF
commit "$LUIS" 30 "Handle negative tide heights" "Springs can drop below chart datum and the table then prints a minus sign, not a hyphen."
cat >> test/tides.test.js <<'EOF'

test("reads a negative height written with a minus sign", () => {
  assert.equal(parseTable("2026-11-03 16:48 L −0.12m")[0].height, -0.12);
});
EOF
commit "$LUIS" 2 "Test negative heights"

# ---------------------------------------------------------------- main moves on
back
cat > docs/usage.md <<'EOF'
# Usage

    tideline <table.txt>

Prints every tide in the table, one per line.

## Table format

    # date       time  H/L  height (m)
    2026-11-02 04:12 H 3.41
    2026-11-02 10:30 L 0.82
EOF
commit "$TOM" 11 "Document the table format"
merge "$MAYA" 9 fix/negative-heights

# ---------------------------------------------------------------- feature/json-output (Tom)
branch feature/json-output
cat > src/cli.js <<'EOF'
#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseTable } from "./tides.js";
import { formatTable } from "./format.js";

const args = process.argv.slice(2);
const json = args.includes("--json");
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("usage: tideline [--json] <table.txt>");
  process.exit(1);
}
const tides = parseTable(readFileSync(file, "utf8"));
console.log(json ? JSON.stringify(tides) : formatTable(tides));
EOF
printf '\n## Flags\n\n- `--json` prints the tides as JSON instead of text.\n' >> docs/usage.md
commit "$TOM" 20 "Add --json output"
cat > src/cli.js <<'EOF'
#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseTable } from "./tides.js";
import { formatTable } from "./format.js";

const args = process.argv.slice(2);
const json = args.includes("--json");
const pretty = args.includes("--pretty");
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("usage: tideline [--json [--pretty]] <table.txt>");
  process.exit(1);
}
const tides = parseTable(readFileSync(file, "utf8"));
console.log(json ? JSON.stringify(tides, null, pretty ? 2 : 0) : formatTable(tides));
EOF
printf -- '- `--pretty` indents the JSON (only with `--json`).\n' >> docs/usage.md
commit "$TOM" 4 "Pretty print JSON with --pretty"

back
merge "$MAYA" 14 feature/station-search
tag "$MAYA" v0.2.0

# ---------------------------------------------------------------- hotfix/rounding (Sam)
branch hotfix/rounding
sed -i.bak 's/\${t.height} m/${t.height.toFixed(2)} m/' src/format.js && rm src/format.js.bak
commit "$SAM" 26 "Round heights to two decimals" "3.4100000000000001 was showing up for some tables because of how the numbers are parsed."
back
merge "$SAM" 1 hotfix/rounding

# ---------------------------------------------------------------- feature/units (Priya, still open)
branch feature/units
cat > src/units.js <<'EOF'
const FEET_PER_METRE = 3.28084;

export function toFeet(metres) {
  return metres * FEET_PER_METRE;
}
EOF
commit "$PRIYA" 18 "Add metre to feet conversion"
cat > src/format.js <<'EOF'
import { toFeet } from "./units.js";

export function formatTide(t, units = "m") {
  const height = units === "ft" ? toFeet(t.height) : t.height;
  return `${t.date} ${t.time}  ${t.kind === "H" ? "High" : "Low "}  ${height.toFixed(2)} ${units}`;
}

export function formatTable(tides, units = "m") {
  return tides.map((t) => formatTide(t, units)).join("\n");
}
EOF
commit "$PRIYA" 5 "Let the formatter print feet"
cat >> test/tides.test.js <<'EOF'

import { toFeet } from "../src/units.js";

test("converts metres to feet", () => {
  assert.ok(Math.abs(toFeet(1) - 3.28084) < 1e-9);
});
EOF
commit "$PRIYA" 3 "Test the feet conversion"

# ---------------------------------------------------------------- release
back
merge "$TOM" 22 feature/json-output
sed -i.bak 's/"version": "0.1.0"/"version": "0.3.0"/' package.json && rm package.json.bak
commit "$MAYA" 9 "Bump version to 0.3.0"
tag "$MAYA" v0.3.0

# ---------------------------------------------------------------- feature/ci (Sam, only exists on the remote)
branch feature/ci
mkdir -p .github/workflows
cat > .github/workflows/ci.yml <<'EOF'
name: ci
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm test
EOF
commit "$SAM" 12 "Run the tests on every push"
back

# ---------------------------------------------------------------- the remote
git remote add origin "$ORIGIN"
git push -q origin --all
git push -q origin --tags
git branch -q -D feature/ci
git branch -q --set-upstream-to=origin/main main

# someone else pushes to main (we will be one behind) ...
CLONE="$(mktemp -d)"
git clone -q "$ORIGIN" "$CLONE/c"
(
  cd "$CLONE/c"
  git config commit.gpgsign false
  sed -i.bak 's/  { id: "lei"/  { id: "abe", name: "Aberdeen", lat: 57.14, lon: -2.08 },\n  { id: "lei"/' src/stations.js && rm src/stations.js.bak
  git add -A
  tick 6
  as "$PRIYA" git commit -q -m "Add Aberdeen to the stations"
  git push -q origin main
)
rm -rf "$CLONE"
# ... and we are one ahead
printf '\nSee [docs/usage.md](docs/usage.md) for the table format and flags.\n' >> README.md
commit "$MAYA" 2 "Link the usage guide from the README"
git fetch -q origin

# ---------------------------------------------------------------- stashes, worktree, uncommitted work
sed -i.bak 's|^console.log(json|const colour = process.stdout.isTTY;\nconsole.log(json|' src/cli.js && rm src/cli.js.bak
tick 3; as "$MAYA" git stash push -q -m "WIP: colour output for terminals"
printf '\n// Box drawing layout, to compare with the plain one.\nexport const BOX = "─";\n' >> src/format.js
tick 2; as "$MAYA" git stash push -q -m "Try a table layout with box drawing"

git worktree add -q "$DEST/tideline-caching" feature/caching

# uncommitted: one file changed (unstaged), one staged, one new
printf '\nexport function formatHeader() {\n  return "Date       Time   Tide  Height";\n}\n' >> src/format.js
sed -i.bak 's/  { id: "lei"/  { id: "pom", name: "Portsmouth", lat: 50.8, lon: -1.11 },\n  { id: "lei"/' src/stations.js && rm src/stations.js.bak
git add src/stations.js
printf '# Changelog\n\n## Unreleased\n\n- Print a header row above the table.\n' > docs/changelog.md

echo
echo "Demo repository: $REPO"
git -C "$REPO" status -sb | head -8
git -C "$REPO" log --oneline --graph --all --decorate | head -40
