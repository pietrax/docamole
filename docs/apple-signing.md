# Signing and notarizing Docamole for macOS

The [Desktop workflow](../.github/workflows/desktop.yml) builds Intel and Apple Silicon previews in separate jobs. Only artifacts ending in `-notarized` have passed Apple notarization and Gatekeeper assessment. Each contains a ZIP and a SHA-256 checksum. No GitHub Release is created.

## One-time setup

Use the repository's **Settings → Environments → apple-signing**. Restrict deployments to the branch `feature/v3-desktop` and give write access only to trusted maintainers. Anyone who can change the workflow on an allowed branch can change how it uses secrets. Require `pietrax` as the sole reviewer, allow the owner to approve their own runs and disable administrator bypass. Keep these secrets scoped to this environment. Update the environment policy and the workflow branch check together if the release branch changes.

In Apple Developer, use a **Developer ID Application** certificate for the publishing team. Export it with its private key from Keychain Access as a password-protected PKCS#12 file. A downloaded public certificate alone cannot sign code. Create a dedicated team API key in App Store Connect with access to the notary service. Keep the original credentials outside the checkout.

| Environment setting | Kind | Value |
| --- | --- | --- |
| `APPLE_TEAM_ID` | Variable | Ten-character Apple Developer Team ID expected on the certificate |
| `APPLE_CERTIFICATE_BASE64` | Secret | Base64 of the PKCS#12 file |
| `APPLE_CERTIFICATE_PASSWORD` | Secret | Password for the PKCS#12 file |
| `APPLE_API_KEY_BASE64` | Secret | Base64 of the App Store Connect team key file, in P8 format |
| `APPLE_API_KEY_ID` | Secret | Key ID shown for that API key |
| `APPLE_API_ISSUER_ID` | Secret | App Store Connect issuer UUID |

Use the **environment** secret form or the authenticated GitHub CLI. These examples read files from a private folder on your Mac. Adjust both paths before running. The CLI prompts for the three remaining values. Keep them out of shell history, chat, logs and commits.

```bash
repo=pietrax/docamole
env=apple-signing
base64 -i "$HOME/private/developer.p12" | gh secret set APPLE_CERTIFICATE_BASE64 -R "$repo" -e "$env"
gh secret set APPLE_CERTIFICATE_PASSWORD -R "$repo" -e "$env"
base64 -i "$HOME/private/AuthKey.p8" | gh secret set APPLE_API_KEY_BASE64 -R "$repo" -e "$env"
gh secret set APPLE_API_KEY_ID -R "$repo" -e "$env"
gh secret set APPLE_API_ISSUER_ID -R "$repo" -e "$env"
```

## Run and verify

Push a trusted commit to the desktop branch or re-run all jobs on a reviewed run. Packaging runs without credentials. Once the previews pass, review both Mac jobs together in **Review deployments**. Check the commit, the workflow and the signing code before approving `apple-signing`. An approved job can use its environment secrets. Reject unexpected requests. Each Mac job checks the team and the presence of all five secrets before it starts signing. For a manual preview without signing, turn off `sign_macos` when dispatch is available.

The signing jobs use fresh macOS runners and the preview from the same run. Each imports the identity as non-extractable, adds its temporary keychain to the user search list and verifies the team and fingerprint. The job signs both bundled helpers in `Contents/Helpers` without JIT entitlements, then signs the app. After signing nested code with the hardened runtime and secure timestamps, it restores the search list and deletes the temporary keychain, including when signing fails. A separate step submits a ZIP using `notarytool`. Only an accepted submission is stapled. The workflow re-creates the ZIP, extracts it, verifies the signature, ticket and Gatekeeper decision, and checks the team and timestamp on both document tools, then tests thumbnails, pasted text, PDF and Word with an empty tool search path before uploading the final artifact.

The job prints the submission ID after the upload, then polls Apple for that ID for up to 45 minutes. Temporary status errors retry the check without uploading a second copy. If the wait times out, check `xcrun notarytool info` for that ID. If the upload returned no ID, check `xcrun notarytool history` before retrying. For rejections the job prints a limited issue summary. Retrieve the full report privately with `xcrun notarytool log` using authorized team credentials. Never distribute a preview as a notarized build.

[Apple notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) · [GitHub certificate handling](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications)
