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
