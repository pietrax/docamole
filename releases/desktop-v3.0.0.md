# Docamole Desktop 3.0.0

The first stable desktop release for Mac and Windows turns Markdown into branded PDF and editable Word files on your computer. Pandoc, Typst and the local MCP server are included.

**Upgrading from an alpha?** Download 3.0.0 once. Keep your existing templates and settings. Future stable releases appear in **Updates**.

## Download and install

| Computer | Download |
| --- | --- |
| Mac with Apple silicon | [Docamole for Mac · ARM64](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-macos-arm64-notarized.zip) |
| Mac with Intel | [Docamole for Mac · x64](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-macos-x64-notarized.zip) |
| Windows x64 | [Docamole for Windows](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-windows-x64.zip) |

Check the ZIP against its matching SHA-256 file in the release assets.

- **Mac** — Extract the ZIP and move `Docamole.app` to Applications. Both Mac packages are signed with Developer ID and notarized by Apple.
- **Windows** — Extract the entire ZIP into its own writable local folder and open `Docamole.exe`. Keep your documents outside that folder. Windows may show a SmartScreen warning because the Windows build is unsigned.

## What's included

- Drop up to 200 Markdown files at once or paste text. Pick a template and export PDF, Word or both. Existing files are preserved.
- Create and share templates with a logo, bundled fonts and justified body text. Review team revisions before applying them.
- Use the **MCP** tab to select a project folder, test the local server and copy settings for Claude Desktop, ChatGPT Desktop or Codex.
- Check for updates manually or once a day. You choose when to download. Docamole checks the package size and SHA-256 against the website and GitHub. On Mac, the update installs at restart or when you quit. On Windows choose **Restart and update**.

[Desktop guide](https://github.com/pietrax/docamole/blob/desktop-v3.0.0/docs/desktop.md) · [Connect an assistant](https://github.com/pietrax/docamole/blob/desktop-v3.0.0/docs/mcp.md) · [Stable CLI 2.0.0](https://github.com/pietrax/docamole/releases/tag/v2.0.0) · [Changes since alpha.4](https://github.com/pietrax/docamole/compare/desktop-v3.0.0-alpha.4...desktop-v3.0.0)
