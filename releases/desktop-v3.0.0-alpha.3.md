# Docamole Desktop 3.0.0-alpha.3 · Preview for macOS and Windows

**This is a preview.** Try it on copies of your documents and keep the [stable CLI 2.0.0](https://github.com/pietrax/docamole/releases/tag/v2.0.0) for production work. Your templates and settings are shared with the CLI and stay in place.

Drop up to 200 Markdown files into Desktop, pick a template and export PDF and Word documents on your computer. Desktop always renders [offline](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.3/docs/offline.md) and never overwrites existing files.

## Install

The ZIP includes Pandoc and Typst. You can work offline from the first launch.

1. Download the ZIP for your computer below and check it against its `.sha256` file.
2. **macOS** — Extract the ZIP, move `Docamole.app` to Applications and open it. The app is signed with Developer ID and notarized by Apple.
3. **Windows** — Extract the whole ZIP, keep the folder together and launch `Docamole.exe`. The Windows build is not signed yet, so SmartScreen may ask for confirmation.

| Computer | File |
| --- | --- |
| Mac with Apple silicon | `docamole-3.0.0-alpha.3-macos-arm64-notarized.zip` |
| Mac with an Intel processor | `docamole-3.0.0-alpha.3-macos-x64-notarized.zip` |
| Windows x64 | `docamole-3.0.0-alpha.3-windows-x64.zip` |

## What's new

- Wide PDF tables wrap long names, links and inline code within the cell. Identifiers break at separators when possible.
- Word reserves room for the logo, header, footer and rules when a table continues on the next page. Table headings repeat and cells stay editable.
- Export PDF and Word right after opening the app. No terminal, tool installation or first-run download is required.
- Convert line breaks in tables, common HTML formatting and page breaks in files and pasted text. Unsupported commands appear as literal text with a review notice.
- Read conversion errors and warnings in the language selected in Desktop. Original files and existing exports stay intact.

[Desktop guide](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.3/docs/desktop.md) · [Team templates](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.3/README.md#keep-the-team-on-the-same-revision) · [All changes](https://github.com/pietrax/docamole/compare/desktop-v3.0.0-alpha.1...desktop-v3.0.0-alpha.3)
