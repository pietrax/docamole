# Docamole Desktop 3.0.0-alpha.1 · Preview for macOS and Windows

**This is a preview.** Try it on copies of your documents and keep the [stable CLI 2.0.0](https://github.com/pietrax/docamole/releases/tag/v2.0.0) for production work. Your templates and settings are shared with the CLI and stay in place.

Drop up to 200 Markdown files into Desktop, pick a template and export PDF and Word documents on your computer. Desktop always renders [offline](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.1/docs/offline.md) and never overwrites existing files.

## Install

1. Install [Pandoc](https://pandoc.org/installing.html) 3.1.2+ and [Typst](https://github.com/typst/typst/releases) 0.12+ on your `PATH`. On macOS with Homebrew, run `brew install pandoc typst`. Node.js is not required.
2. Download the ZIP for your computer below and check it against its `.sha256` file.
3. **macOS** — Extract the ZIP, move `Docamole.app` to Applications and open it. The app is signed with Developer ID and notarized by Apple.
4. **Windows** — Extract the whole ZIP, keep the folder together and launch `Docamole.exe`. The Windows build is not signed yet, so SmartScreen may ask for confirmation.

| Computer | File |
| --- | --- |
| Mac with Apple silicon | `docamole-3.0.0-alpha.1-macos-arm64-notarized.zip` |
| Mac with an Intel processor | `docamole-3.0.0-alpha.1-macos-x64-notarized.zip` |
| Windows x64 | `docamole-3.0.0-alpha.1-windows-x64.zip` |

## What's new

- **Desktop app** — A batch queue for Markdown files, the template editor and PDF and Word export in one window.
- **Team templates** — Connect template ZIPs from a shared folder or a public HTTPS link. Review the name and revision before you add an update.
- **Safer standard rendering** — Without `--offline`, the CLI and the local editor now read local images only from the document folder, with relative paths, and only PNG, JPEG, GIF and self-contained SVG files. Other local images are skipped with a warning. Typst compiles inside a private folder, so a document cannot copy other files from your computer into its output.
- **Hardened app** — The signed app can no longer run as a plain Node.js runtime. Desktop builds use locked dependencies and commit-pinned GitHub Actions.

[Desktop guide](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.1/docs/desktop.md) · [Team templates](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.1/README.md#keep-the-team-on-the-same-revision) · [All changes](https://github.com/pietrax/docamole/compare/v2.0.0...desktop-v3.0.0-alpha.1)
