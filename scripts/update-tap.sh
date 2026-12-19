#!/usr/bin/env bash
# Opens a PR on pietrax/homebrew-tap with the updated formula. Requires GH_TOKEN with access to the tap.
set -euo pipefail
VERSION="$1"
TARBALL="$2"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SHA=$(shasum -a 256 "$TARBALL" | cut -d' ' -f1)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

gh auth setup-git
gh repo clone pietrax/homebrew-tap "$WORK/tap"
cd "$WORK/tap"
git checkout -b "docamole-$VERSION"
mkdir -p Formula
sed -e "s/__VERSION__/$VERSION/g" -e "s/__SHA256__/$SHA/g" "$ROOT/packaging/homebrew/docamole.rb.template" > Formula/docamole.rb
git add Formula/docamole.rb
git -c user.name="docamole release" -c user.email="noreply@github.com" commit -m "docamole $VERSION"
git push -u origin "docamole-$VERSION"
gh pr create --title "docamole $VERSION" --body "Automatic formula update to version $VERSION."
