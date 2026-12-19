# Publish a release

1. Set the same version in `package.json`, the root of `package-lock.json`, `Formula/mdpress.rb` (including its Git tag) and the README download links and commands. Add release notes at `releases/vX.Y.Z.md`.
2. Run `npm ci`, `npm run typecheck`, `npm run check:lang` and `npm test`. In a clean macOS checkout run `./scripts/package.sh` and `./scripts/smoke-tarball.sh release/mdpress-X.Y.Z.tar.gz`. The package script builds both archives and their SHA-256 files.
3. Check CI on Windows, Linux and macOS. The platform tests exercise the CLI, MCP, embedded images and real Mermaid diagrams. The pull request also checks the extracted packages. To test an extracted copy locally, run `node scripts/smoke-platform.mjs <path-to-unpacked-app>` from the checkout.
4. Merge into `main` after CI passes. Create `release/vX.Y.Z` from the verified main commit to start the release workflow. Alternatively, push a matching version tag.
5. The release workflow checks the version, builds the downloads once, then tests the ZIP on Windows and the tarball on Linux and macOS before publishing those same files. A release branch must point at the current main commit. It never advances main or changes an existing tag.
6. Verify that the tag points to the intended commit and that the GitHub release has two archives and two checksum files. The Homebrew formula builds from the tag. Run `brew update`, `brew install pietrax/mdpress/mdpress` and `brew test pietrax/mdpress/mdpress` with the tap configured.

## Check a download

Place the archive and its corresponding checksum in the same folder and run the matching command. Replace X.Y.Z with the downloaded version.

```powershell
$file = 'mdpress-X.Y.Z.zip'
if ((Get-FileHash $file -Algorithm SHA256).Hash -ne (Get-Content "$file.sha256").Split(' ')[0]) { throw 'Checksum mismatch' }
```

```sh
shasum -a 256 -c mdpress-X.Y.Z.tar.gz.sha256
```
