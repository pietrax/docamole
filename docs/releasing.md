# Publish a Docamole release

1. Set the same version in `package.json`, the root of `package-lock.json`, `Formula/docamole.rb` (including its Git tag) and the README download links and commands. Add release notes at `releases/vX.Y.Z.md`.
2. Run `npm ci`, `npm run typecheck`, `npm run check:lang` and `npm test`. In a clean macOS checkout run `./scripts/package.sh` and `./scripts/smoke-tarball.sh release/docamole-X.Y.Z.tar.gz`. The package script builds both archives and their SHA-256 files.
3. Check CI on Windows, Linux and macOS. The platform tests exercise both CLI names, both MCP tool sets, embedded images and real Mermaid diagrams. The pull request also checks the extracted packages. To test an extracted copy locally, run `node scripts/smoke-platform.mjs <path-to-unpacked-app>` from the checkout.
4. Merge into `main` after CI passes. Create `release/vX.Y.Z` from the verified main commit to start the release workflow. Alternatively, push a matching version tag.
5. The release workflow checks the version, builds the downloads once, then tests the ZIP on Windows and the tarball on Linux and macOS before publishing those same files. A release branch must point at the current main commit. It never advances main or changes an existing tag.
6. Verify that the tag points to the intended commit and that the GitHub release has two archives and two checksum files. The Homebrew formula builds from the tag. Run `brew update`, `brew install pietrax/docamole/docamole` and `brew test pietrax/docamole/docamole` with the tap configured.

## Switch an existing Homebrew installation

The Docamole formula installs both `docamole` and `mdpress`. If you installed mdpress from the old tap, unlink that formula before installing Docamole so the two formulas do not compete for the same executable.

```sh
brew unlink mdpress
brew tap pietrax/docamole https://github.com/pietrax/docamole.git
brew install pietrax/docamole/docamole
docamole doctor
mdpress --version
```

Unlinking leaves the old installation and user templates on disk. Existing scripts can keep using `mdpress`. For a new installation skip the unlink step.

## Check a download

Place the archive and its corresponding checksum in the same folder and run the matching command. Replace X.Y.Z with the downloaded version.

```powershell
$file = 'docamole-X.Y.Z.zip'
if ((Get-FileHash $file -Algorithm SHA256).Hash -ne (Get-Content "$file.sha256").Split(' ')[0]) { throw 'Checksum mismatch' }
```

```sh
shasum -a 256 -c docamole-X.Y.Z.tar.gz.sha256
```

## Distribute the GitHub Action and MCP bundle

The Action lives at the root of this repository. Keep its `action-v1` branch on a reviewed commit that has passed the Document action tests. Update the release URL and pinned archive digest together when changing the CLI used by the Action.

The MCP Registry workflow packages the published application, independent of the local build. Its release input, digest and verified Git tag are pinned to 2.0.0. For a new release, update those values, the manifest, the expected version and the release branch guard before publishing. Do not change published bundle bytes for an existing version.

For a local check, place the official tarball and its checksum in `release/`. Use Python 3.10+ and the rendering tools listed in the [installation guide](../README.md#installation).

```sh
python3 registry/build.py release/docamole-2.0.0.tar.gz
bundle_dir=$(mktemp -d)
unzip -q registry/dist/docamole-2.0.0.mcpb -d "$bundle_dir"
npx --yes @anthropic-ai/mcpb@2.1.2 validate "$bundle_dir/manifest.json"
python3 registry/smoke.py
(cd registry/dist && mcp-publisher validate)
```

Pull requests only validate. After merge, start **MCP Registry** from the Actions tab on `main` or create `publish/mcp-v2.0.0` at the current main commit. The workflow adds verified assets to the existing release, checks the public download, authenticates to the registry via GitHub OIDC and checks the published version and SHA-256. A retry accepts identical existing assets and refuses replacements.
