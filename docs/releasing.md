# Publish a release

1. Set the same version in `package.json`, the root of `package-lock.json` and `Formula/mdpress.rb`, including its Git tag. Add release notes at `releases/vX.Y.Z.md`.
2. Run `npm ci`, `npm run typecheck`, `npm run check:lang` and `npm test`. Run `./scripts/package.sh` and `./scripts/smoke-tarball.sh release/mdpress-X.Y.Z.tar.gz` in a clean checkout.
3. Merge the reviewed changes into `main` after CI passes. Start the release workflow on the verified main commit by creating the branch `release/vX.Y.Z` from it. Alternatively, push a matching version tag.
4. Check the release notes, downloadable archive and checksum. The workflow tests the package before publishing the tag and release. A release branch must point at the current main commit. It never advances main or changes an existing tag.
5. The Homebrew formula lives in the same repository and builds from the tag. Run `brew update`, `brew install pietrax/mdpress/mdpress` and `brew test pietrax/mdpress/mdpress` on a machine with the tap configured.

To verify a downloaded archive from the directory containing both files, run `shasum -a 256 -c mdpress-X.Y.Z.tar.gz.sha256`.
