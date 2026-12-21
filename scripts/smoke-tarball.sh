#!/usr/bin/env bash
# Extracts the tarball into a temporary directory and runs doctor and render the way Homebrew would.
set -euo pipefail
TARBALL="$1"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
tar -xzf "$TARBALL" -C "$WORK"
APP=$(find "$WORK" -mindepth 1 -maxdepth 1 -type d | head -1)
export DOCAMOLE_HOME="$WORK/home"
export DOCAMOLE_TEMPLATES_DIR="$WORK/home/templates"
test -f "$APP/skills/docamole/SKILL.md"
test -s "$APP/dist/web/index.html"
test -s "$APP/assets/brand/docamole.png"
cmp "$APP/assets/brand/docamole.png" "$APP/dist/web/docamole.png"
test -s "$APP/docs/media/docamole.gif"
test -s "$APP/docs/desktop.md"
test -s "$APP/docs/apple-signing.md"
test -x "$APP/bin/mdpress.js"
test -x "$APP/bin/docamole.js"
"$APP/bin/docamole.js" templates import "$APP/examples/fleet/fleet.zip"
"$APP/bin/docamole.js" render "$APP/examples/fleet/fleet.md" -t fleet@1 --offline -o "$WORK/check" -f pdf,docx
test -s "$WORK/check.pdf"
test -s "$WORK/check.docx"
printf '%s\n' '{"jsonrpc":"2.0","id":9,"method":"ping"}' | "$APP/bin/docamole.js" mcp | grep -q '"result"'
node "$APP/bin/docamole.js" doctor
printf -- '---\ntitle: Sample\n---\n\n# Hello\n\nText.\n' > "$WORK/sample.md"
node "$APP/bin/docamole.js" render "$WORK/sample.md" -f pdf,docx -t report
test -s "$WORK/sample.pdf"
test -s "$WORK/sample.docx"
echo "smoke test ok"
