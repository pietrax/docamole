#!/usr/bin/env bash
# Run after npm run build. Extra tools for this example only:
# zip, Poppler, ImageMagick 7, and LibreOffice (set SOFFICE if needed).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
sample="$root/examples/fleet"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export DOCAMOLE_HOME="$tmp/config"
export DOCAMOLE_TEMPLATES_DIR="$tmp/config/templates"
mkdir -p "$tmp/word" "$root/docs/media"

cd "$sample"
if [[ $# -eq 0 ]]; then
  typst compile --ppi 216 availability.typ availability.png
  (cd template && zip -qX "$tmp/fleet.zip" template.json logo.svg)
  cp "$tmp/fleet.zip" .
  docamole="${DOCAMOLE_BIN:-$root/bin/docamole.js}"
  "$docamole" templates import fleet.zip
  "$docamole" render fleet.md -t fleet -f pdf,docx
elif [[ $# -ne 1 || "$1" != "--animation-only" ]]; then
  echo 'Usage: bash scripts/demo.sh [--animation-only]' >&2
  exit 1
fi

cp fleet.md fleet.pdf fleet.docx "$root/scripts/demo.typ" "$root/assets/brand/docamole.png" "$tmp"
cd "$tmp"
"${SOFFICE:-soffice}" "-env:UserInstallation=$(node -p 'require("node:url").pathToFileURL(process.cwd() + "/profile").href')" \
  --headless --norestore --convert-to pdf --outdir word fleet.docx
pdftoppm -scale-to 1260 -singlefile -png fleet.pdf pdf
pdftoppm -scale-to 1260 -singlefile -png word/fleet.pdf docx
typst compile --ppi 72 demo.typ 'frame-{0p}.png'

shots=(frame-*.png)
frames=()
# Six transition frames separate the two static previews and close the loop.
last_typed=$((${#shots[@]} - 7))
for i in "${!shots[@]}"; do
  case "$i" in
    0|7) delay=285 ;;
    8|"$last_typed") delay=36 ;;
    *) delay=7 ;;
  esac
  frames+=(-delay "$delay" "${shots[$i]}")
done
# A shared palette keeps static text pixel-identical across frames.
magick frame-01.png frame-08.png +append +dither -colors 240 -unique-colors palette.png
magick "${frames[@]}" -loop 0 +dither -remap palette.png -layers Optimize "$root/docs/media/docamole.gif"
