# Docamole Desktop 3.0.0-alpha.4 · Preview for macOS and Windows

**This is a preview.** Try it on copies of your documents and keep the [stable CLI 2.0.0](https://github.com/pietrax/docamole/releases/tag/v2.0.0) for production work. Your templates and settings are shared with the CLI and stay in place.

Drop up to 200 Markdown files into Desktop, pick a template and export PDF and Word documents on your computer. Desktop always renders [offline](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.4/docs/offline.md) and never overwrites existing files.

## Install

The ZIP includes Pandoc and Typst. You can work offline from the first launch.

1. Download the ZIP for your computer below and check it against its `.sha256` file.
2. **macOS** — Extract the ZIP, move `Docamole.app` to Applications and open it. The app is signed with Developer ID and notarized by Apple.
3. **Windows** — Extract the whole ZIP, keep the folder together and launch `Docamole.exe`. The Windows build is not signed yet, so SmartScreen may ask for confirmation.

| Computer | File |
| --- | --- |
| Mac with Apple silicon | `docamole-3.0.0-alpha.4-macos-arm64-notarized.zip` |
| Mac with an Intel processor | `docamole-3.0.0-alpha.4-macos-x64-notarized.zip` |
| Windows x64 | `docamole-3.0.0-alpha.4-windows-x64.zip` |

## What's new

- [Add fonts to a template](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.4/docs/templates.md#bundle-fonts-with-a-template) and share the ZIP with your team. Select static TrueType files and their license texts together. Only include fonts you can redistribute and embed in editable documents.
- Preview and export PDFs offline using the template’s fonts without installing them. Editable Word files include full font faces for apps that support embedded fonts.
- Enable **Justify body text** to align paragraphs to both margins while preserving headings, tables, headers and footers.
- Existing templates keep their alignment. Upgrade everyone to this preview before sharing templates with fonts, since earlier versions can lose the attachments.

[Desktop guide](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.4/docs/desktop.md) · [Team templates](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.4/README.md#keep-the-team-on-the-same-revision) · [All changes](https://github.com/pietrax/docamole/compare/desktop-v3.0.0-alpha.3...desktop-v3.0.0-alpha.4)
