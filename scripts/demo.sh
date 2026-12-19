#!/usr/bin/env bash
# Run after npm run build. Extra tools for this example only:
# zip, Poppler, ImageMagick 7, and LibreOffice (set SOFFICE if needed).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
sample="$root/examples/fleet"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export MDPRESS_HOME="$tmp/config"
export MDPRESS_TEMPLATES_DIR="$tmp/config/templates"
mkdir -p "$tmp/word" "$root/docs/media"

cd "$sample"
typst compile --ppi 216 availability.typ availability.png
(cd template && zip -qX "$tmp/fleet.zip" template.json logo.svg)
cp "$tmp/fleet.zip" .
mdpress="${MDPRESS_BIN:-$root/bin/mdpress.js}"
"$mdpress" templates import fleet.zip
"$mdpress" render fleet.md -t fleet -f pdf,docx

cp fleet.md fleet.pdf fleet.docx "$root/scripts/demo.typ" "$tmp"
cd "$tmp"
"${SOFFICE:-soffice}" "-env:UserInstallation=$(node -p 'require("node:url").pathToFileURL(process.cwd() + "/profile").href')" \
  --headless --norestore --convert-to pdf --outdir word fleet.docx
pdftoppm -scale-to 1260 -singlefile -png fleet.pdf pdf
pdftoppm -scale-to 1260 -singlefile -png word/fleet.pdf docx
typst compile --ppi 72 demo.typ 'frame-{0p}.png'

frames=()
n=0
for frame in frame-*.png; do
  n=$((n+1))
  case "$n" in
    1|8) delay=250 ;;
    9|31) delay=38 ;;
    *) delay=7 ;;
  esac
  frames+=(-delay "$delay" "$frame")
done
# A shared palette keeps static text pixel-identical across frames.
magick frame-01.png frame-08.png +append +dither -colors 240 -unique-colors palette.png
magick "${frames[@]}" -loop 0 +dither -remap palette.png -layers Optimize "$root/docs/media/mdpress.gif"
