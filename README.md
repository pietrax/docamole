<p align="center">
  <img src="assets/brand/docamole.png" width="148" alt="Docamole, a smiling avocado holding a document">
</p>
<h1 align="center">docamole</h1>
<p align="center"><strong>Freshly squeezed documents.</strong></p>
<p align="center">
  <strong><a href="https://docamole.dev/?utm_source=github&amp;utm_medium=referral&amp;utm_campaign=docamole_2#playground">Try it in your browser</a></strong> ·
  <a href="#download-docamole-desktop">Download Desktop</a> ·
  <a href="#installation">Install the CLI</a> ·
  <a href="docs/github-action.md">GitHub Action</a> ·
  <a href="#use-with-agents">AI agents</a> ·
  <a href="#upgrading-from-mdpress">Upgrading from mdpress</a>
</p>

**Your AI writes Markdown. Your team delivers branded PDF and Word documents.**

## Download Docamole Desktop

**3.0.0-alpha.4** · Preview for macOS and Windows · [Desktop guide](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.4/docs/desktop.md)

Drop Markdown files into the app to create branded PDFs and editable Word documents offline. Pandoc and Typst are included. [Bundle fonts with your templates](https://github.com/pietrax/docamole/blob/desktop-v3.0.0-alpha.4/docs/templates.md#bundle-fonts-with-a-template) and justify body paragraphs in both formats.

| Download | Size |
| --- | ---: |
| **[↓ Mac · Apple silicon (ZIP)](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0-alpha.4/docamole-3.0.0-alpha.4-macos-arm64-notarized.zip)** | 192 MiB |
| **[↓ Mac · Intel (ZIP)](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0-alpha.4/docamole-3.0.0-alpha.4-macos-x64-notarized.zip)** | 185 MiB |
| **[↓ Windows · x64 (ZIP)](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0-alpha.4/docamole-3.0.0-alpha.4-windows-x64.zip)** | 234 MiB |

Both Mac apps are signed and notarized. Windows may show a SmartScreen warning because the app is unsigned. [Release notes and checksums](https://github.com/pietrax/docamole/releases/tag/desktop-v3.0.0-alpha.4)

## Try Docamole in your browser or terminal

Edit the sample in the browser and download a Word document without an account or installation. The playground supports basic Markdown and uses your browser’s print dialog for PDF.

For automation, [install the CLI](#installation). Design a template once in the local editor. Use the editor, CLI or an AI assistant to turn the same Markdown into an editable Word document for review and a PDF for delivery. Both use your team's logo, typography, colors, headers and footers.

```sh
docamole render brief.md -t report -f pdf,docx --offline
```

![A Markdown fleet report becomes a PDF and an editable Word document](docs/media/docamole.gif)

[Markdown source](examples/fleet/fleet.md) · [PDF](examples/fleet/fleet.pdf) · [Word](examples/fleet/fleet.docx) · [Template ZIP](examples/fleet/fleet.zip) · [Reproduce the example](examples/fleet/)

## Installation

The CLI runs on Windows, Linux and macOS. The [release archives](https://github.com/pietrax/docamole/releases/tag/v2.0.0) include the built app, its JavaScript packages, the web editor and examples. Keep the extracted folder together. There is no npm install step for these downloads.

You need [Node.js](https://nodejs.org/en/download) 24+, [Pandoc](https://pandoc.org/installing.html) 3.1.2+ and [Typst](https://github.com/typst/typst/releases) 0.12+ on PATH for both output formats. Install the same fonts on each machine for consistent pagination. When a bundled template uses Helvetica Neue, Menlo or Georgia and that font is missing, Docamole tries local substitutes for the PDF.

### Windows (PowerShell or Command Prompt)

Install missing tools with their installers or use WinGet in PowerShell.

```powershell
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id JohnMacFarlane.Pandoc
winget install -e --id Typst.Typst
```

Download [docamole-2.0.0.zip](https://github.com/pietrax/docamole/releases/download/v2.0.0/docamole-2.0.0.zip). Open a new PowerShell window in the download folder.

```powershell
Expand-Archive .\docamole-2.0.0.zip -DestinationPath .
cd .\docamole-2.0.0
.\docamole.cmd doctor
.\docamole.cmd render .\assets\sample.md -t report -f pdf,docx --offline -o sample
```

For the remaining examples, add this folder to your user PATH or run `$env:Path = "$PWD;$env:Path"` for this session. You can then run `docamole` from your project. The launcher works in both PowerShell and cmd.exe without WSL.

### Linux or macOS (tarball)

Install the tools above using your distribution's packages or upstream releases. Download [docamole-2.0.0.tar.gz](https://github.com/pietrax/docamole/releases/download/v2.0.0/docamole-2.0.0.tar.gz) and run these commands in the download folder.

```sh
tar -xzf docamole-2.0.0.tar.gz
cd docamole-2.0.0
export PATH="$PWD:$PATH"
docamole doctor
docamole render assets/sample.md -t report -f pdf,docx --offline -o sample
```

Both examples write `sample.pdf` and `sample.docx` in the extracted folder. For future sessions, add the absolute path of this folder to PATH in your shell profile.

### macOS (Homebrew)

Homebrew installs the required tools as dependencies. Use the full Git URL to add the tap.

```sh
brew tap pietrax/docamole https://github.com/pietrax/docamole.git
brew install pietrax/docamole/docamole
docamole doctor
```

For the development branch, use `brew install --HEAD pietrax/docamole/docamole` instead. To run directly from a checkout, see [Build from source](#build-from-source).

## Upgrading from mdpress

Docamole was previously called mdpress. You can keep your templates, settings and scripts.

- The new downloads include both `docamole` and `mdpress`. Replace old paths in PATH or client settings if you moved the app. For Homebrew, [unlink the old formula first](docs/releasing.md#switch-an-existing-homebrew-installation).
- Fresh installs use `~/.config/docamole`. If only `~/.config/mdpress` exists, Docamole uses that profile in place. If both exist, choose one explicitly with `DOCAMOLE_HOME` or leave the new default.
- `DOCAMOLE_HOME`, `DOCAMOLE_TEMPLATES_DIR` and `DOCAMOLE_MCP_ROOT` take precedence over their `MDPRESS_*` equivalents.
- Existing MCP clients can keep running `mdpress mcp` to discover the original tool names. [New configurations](docs/mcp.md) use `docamole mcp`. The [bundled skill](docs/agents.md) is now called `docamole`.

## Try a report

Save this as `brief.md`.

```markdown
---
title: Fleet readiness
author: Operations team
variables:
  client: West District
  protocol: "OPS-0615"
---

# Dispatch for {{client}}

All 94 routes have a vehicle assigned. Two spare vans are ready at Riverside.

| Depot | Ready vans | Routes |
|:------|-----------:|-------:|
| Riverside | 41 | 39 |
| Hillcrest | 31 | 31 |
| Parkside | 24 | 24 |
```

```sh
docamole render brief.md -t report -f pdf,docx --offline
```

This creates `brief.pdf` and `brief.docx` next to the source. Use `-o reviews/brief-r2` for a new revision. The CLI replaces files with the same output name. Word uses native styles, so page breaks can vary with fonts and the application used to open it. Edits to the Word output do not change the Markdown source or the PDF.

## Design your template

Run `docamole serve` to open the editor at [127.0.0.1:4321](http://127.0.0.1:4321). No account or AI subscription is required.

1. In **Templates**, duplicate Standard, Letter, Report or Technical.
2. Choose fonts and colors, add a PNG, JPEG or self-contained SVG logo, and configure the cover, running header and footer. Use `{client}` or `{protocol}` for the custom fields in the example.
3. Save the template and set it as the default. **Convert** and the CLI share that setting. An open draft stays in memory as you switch tabs.
4. Paste Markdown or choose a file, check the PDF preview and download the format you need. Use the CLI for documents with local images.

The web form starts in offline mode. Run `docamole serve --offline` to enforce it on the server. With the CLI, pass `--offline` explicitly. Normal CLI rendering can retrieve external images. Use trusted sources and review [offline restrictions](docs/offline.md).

## Automate a report on GitHub

Use the [Docamole GitHub Action](docs/github-action.md) on an Ubuntu runner after checkout. The example uses the Markdown included in this repository. Replace the input with a file in your project.

```yaml
- uses: pietrax/docamole@action-v1
  with:
    input: examples/fleet/fleet.md
    template: report
    formats: pdf,docx
```

See the [complete workflow](docs/github-action.md) to save the generated files as a downloadable artifact.

## Use with agents

Install the [Docamole skill for Codex or Claude Code](docs/agents.md#install-with-skillssh) in your project.

```sh
npx skills add pietrax/docamole --skill docamole
```

The skill provides instructions. For rendering, give your assistant access to the [local CLI](#installation) or [connect an MCP client](docs/mcp.md). The local `docamole mcp` server exposes two tools over stdio.

| Tool | Purpose |
| --- | --- |
| `docamole_list_templates` | Find installed templates, revisions and the default selection. |
| `docamole_render` | Render a project file offline, creating new files beside it. Existing outputs are protected. |

> Use Docamole to render my brief with the approved Report template. Save the PDF and Word versions as brief-r2 and tell me which revision you used.

## Keep the team on the same revision

```sh
docamole templates new corporate --from report
docamole templates default corporate
docamole templates list
docamole templates export corporate -o corporate.zip
docamole render brief.md -t corporate@1 -f pdf,docx --offline
```

On another machine, run `docamole templates import corporate.zip` once. For a later revision, use `docamole templates import corporate.zip --update` to keep the existing ID. A pinned render such as `corporate@1` stops if the installed revision has changed.

For a shared Git catalog, set `DOCAMOLE_TEMPLATES_DIR` to a dedicated checkout and run `docamole templates sync` explicitly. See [catalog setup, updates and reproducible builds](docs/templates.md).

## More options

- [Document variables](docs/variables.md) work in running headers, footers, paragraphs and tables. YAML also accepts `title`, `subtitle`, `author`, `date`, `toc` and `cover`.
- `--toc`, `--no-toc`, `--cover` and `--no-cover` override document preferences. The web form's automatic setting honors the source.
- [Mermaid diagrams](docs/mermaid.md) can be embedded as PNGs with `--mermaid` and the optional local Mermaid CLI. For offline use, prepare a local PNG first.
- Set interface language with `--lang it`, the web selector, or `"language": "it"` in `~/.config/docamole/config.json`. Document language is a template setting. English and Italian are supported.
- User templates live under `~/.config/docamole/templates/`. Set `DOCAMOLE_HOME` to isolate settings and templates.

## Build from source

Install Git and the [required tools](#installation). Run the same commands in PowerShell or a Unix shell.

```sh
git clone https://github.com/pietrax/docamole.git
cd docamole
npm ci
npm run build
node bin/docamole.js doctor
node bin/docamole.js render assets/sample.md -t report -f pdf,docx --offline
node bin/docamole.js serve
```

For development, run `npm run typecheck`, `npm run check:lang` and `npm test`. Use `npm run dev -- render assets/sample.md` to run the CLI directly from TypeScript. Translations are in `src/i18n/locales/` with English as the reference.

[Release guide](docs/releasing.md) · [MIT license](LICENSE)
