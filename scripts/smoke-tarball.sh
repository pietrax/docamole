#!/usr/bin/env bash
# Extracts the tarball into a temporary directory and runs doctor and render the way Homebrew would.
set -euo pipefail
TARBALL="$1"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
tar -xzf "$TARBALL" -C "$WORK"
APP=$(find "$WORK" -mindepth 1 -maxdepth 1 -type d | head -1)
export MDPRESS_HOME="$WORK/home"
export MDPRESS_TEMPLATES_DIR="$WORK/home/templates"
test -f "$APP/skills/mdpress/SKILL.md"
test -f "$APP/dist/web/index.html"
"$APP/bin/mdpress.js" templates import "$APP/examples/fleet/fleet.zip"
"$APP/bin/mdpress.js" render "$APP/examples/fleet/fleet.md" -t fleet@1 --offline -o "$WORK/check" -f pdf,docx
test -s "$WORK/check.pdf"
test -s "$WORK/check.docx"
printf '%s\n' '{"jsonrpc":"2.0","id":9,"method":"ping"}' | "$APP/bin/mdpress.js" mcp | grep -q '"result"'
node "$APP/bin/mdpress.js" doctor
printf -- '---\ntitle: Sample\n---\n\n# Hello\n\nText.\n' > "$WORK/sample.md"
node "$APP/bin/mdpress.js" render "$WORK/sample.md" -f pdf,docx -t report
test -s "$WORK/sample.pdf"
test -s "$WORK/sample.docx"
echo "smoke test ok"
