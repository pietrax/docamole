#!/usr/bin/env bash
# Build from an npm ci checkout. Stage only the exact production dependency graph.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
STAGE_ROOT=$(mktemp -d)
trap 'rm -rf "$STAGE_ROOT"' EXIT
STAGE="$STAGE_ROOT/mdpress-$VERSION"
mkdir -p "$STAGE/docs" "$STAGE/scripts"
npm run build
cp -R bin dist templates assets skills examples releases package.json package-lock.json README.md LICENSE "$STAGE/"
cp -R docs/{agents,mcp,mermaid,offline,releasing,templates,variables}.md docs/media "$STAGE/docs/"
cp scripts/demo.sh scripts/demo.typ "$STAGE/scripts/"
npm ls --omit=dev --all --parseable > "$STAGE_ROOT/deps"
node --input-type=module - "$STAGE" "$STAGE_ROOT/deps" <<'JS'
import { cpSync, readFileSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
const [dest, file] = process.argv.slice(2);
const lock = JSON.parse(readFileSync('package-lock.json')).packages;
for (const path of readFileSync(file, 'utf8').trim().split('\n')) {
  const name = relative(process.cwd(), path);
  if (!name) continue;
  const found = JSON.parse(readFileSync(join(path, 'package.json')));
  if (!name.startsWith('node_modules/') || lock[name]?.version !== found.version) {
    throw new Error('Unexpected dependency ' + name);
  }
  cpSync(path, join(dest, name), { recursive: true, filter: (p) => basename(p) !== 'node_modules' });
}
JS
mkdir -p release
export COPYFILE_DISABLE=1
tar -czf "release/mdpress-$VERSION.tar.gz" -C "$STAGE_ROOT" "mdpress-$VERSION"
(cd release && shasum -a 256 "mdpress-$VERSION.tar.gz" > "mdpress-$VERSION.tar.gz.sha256")
cat "release/mdpress-$VERSION.tar.gz.sha256"
