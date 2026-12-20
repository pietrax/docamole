#!/usr/bin/env bash
# Install the pinned Linux x64 publisher only after checking its release identity.
set -euo pipefail
version=v1.8.28
archive=mcp-publisher_linux_amd64.tar.gz
base="https://github.com/modelcontextprotocol/registry/releases/download/$version"
mkdir -p "$RUNNER_TEMP/publisher"
cd "$RUNNER_TEMP/publisher"
for file in "$archive" "$archive.sigstore.json"; do
  curl -fsSL --retry 3 "$base/$file" -o "$file"
done
cosign verify-blob --bundle "$archive.sigstore.json" \
  --certificate-identity "https://github.com/modelcontextprotocol/registry/.github/workflows/release.yml@refs/tags/$version" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" "$archive"
tar xzf "$archive" mcp-publisher
echo "$PWD" >> "$GITHUB_PATH"
