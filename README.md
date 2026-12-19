# mdpress

**Your AI writes Markdown. Your team delivers branded PDF and Word documents.**

Design a template once in your browser. Apply it to a report from the command line, an AI assistant or the same local web app. Review an editable Word document and share a PDF with the same logo, typography, colors and page furniture.

![A Markdown fleet report becomes a PDF and an editable Word document](docs/media/mdpress.gif)

[Markdown source](examples/fleet/fleet.md) · [PDF](examples/fleet/fleet.pdf) · [Word](examples/fleet/fleet.docx) · [Template ZIP](examples/fleet/fleet.zip) · [Reproduce the example](examples/fleet/)

## Installation

The CLI runs on Windows, Linux and macOS. The [release archives](https://github.com/pietrax/mdpress/releases/tag/v1.1.0) include the built app, its JavaScript packages, the web editor and examples. Keep the extracted folder together. There is no npm install step for these downloads.

You need [Node.js](https://nodejs.org/en/download) 22.12+, [Pandoc](https://pandoc.org/installing.html) 3.1.2+ and [Typst](https://github.com/typst/typst/releases) 0.12+ on PATH for both output formats. Install the same fonts on each machine for consistent pagination. When a bundled template uses Helvetica Neue, Menlo or Georgia and that font is missing, mdpress tries local substitutes for the PDF.

### Windows (PowerShell or Command Prompt)

Install missing tools with their installers or use WinGet in PowerShell.

```powershell
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id JohnMacFarlane.Pandoc
winget install -e --id Typst.Typst
```

Download [mdpress-1.1.0.zip](https://github.com/pietrax/mdpress/releases/download/v1.1.0/mdpress-1.1.0.zip). Open a new PowerShell window in the download folder.

```powershell
Expand-Archive .\mdpress-1.1.0.zip -DestinationPath .
cd .\mdpress-1.1.0
.\mdpress.cmd doctor
.\mdpress.cmd render .\assets\sample.md -t report -f pdf,docx --offline -o sample
```

For the remaining examples, add this folder to your user PATH or run `$env:Path = "$PWD;$env:Path"` for this session. You can then run `mdpress` from your project. The launcher works in both PowerShell and cmd.exe without WSL.

### Linux or macOS (tarball)

Install the tools above using your distribution's packages or upstream releases. Download [mdpress-1.1.0.tar.gz](https://github.com/pietrax/mdpress/releases/download/v1.1.0/mdpress-1.1.0.tar.gz) and run these commands in the download folder.

```sh
tar -xzf mdpress-1.1.0.tar.gz
cd mdpress-1.1.0
export PATH="$PWD:$PATH"
mdpress doctor
mdpress render assets/sample.md -t report -f pdf,docx --offline -o sample
```

Both examples write `sample.pdf` and `sample.docx` in the extracted folder. For future sessions, add the absolute path of this folder to PATH in your shell profile.

### macOS (Homebrew)

Homebrew installs the required tools as dependencies. Use the full Git URL to add the tap.

```sh
brew tap pietrax/mdpress https://github.com/pietrax/mdpress.git
brew install pietrax/mdpress/mdpress
mdpress doctor
```

For the development branch, use `brew install --HEAD pietrax/mdpress/mdpress` instead. To run directly from a checkout, see [Build from source](#build-from-source).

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
mdpress render brief.md -t report -f pdf,docx --offline
```

This creates `brief.pdf` and `brief.docx` next to the source. Use `-o reviews/brief-r2` for a new revision. The CLI replaces files with the same output name. Word uses native styles, so page breaks can vary with fonts and the application used to open it. Edits to the Word output do not change the Markdown source or the PDF.

## Design your template

Run `mdpress serve` to open the editor at [127.0.0.1:4321](http://127.0.0.1:4321). No account or AI subscription is required.

1. In **Templates**, duplicate Standard, Letter, Report or Technical.
2. Choose fonts and colors, add a PNG, JPEG or self-contained SVG logo, and configure the cover, running header and footer. Use `{client}` or `{protocol}` for the custom fields in the example.
3. Save the template and set it as the default. **Convert** and the CLI share that setting. An open draft stays in memory as you switch tabs.
4. Paste Markdown or choose a file, check the PDF preview and download the format you need. Use the CLI for documents with local images.

The web form starts in offline mode. Run `mdpress serve --offline` to enforce it on the server. With the CLI, pass `--offline` explicitly. Normal CLI rendering can retrieve external images. Use trusted sources and review [offline restrictions](docs/offline.md).

## Use with agents

[Install the shared Codex and Claude Code skill](docs/agents.md) or [connect an MCP client](docs/mcp.md). The local `mdpress mcp` server exposes two tools over stdio.

| Tool | Purpose |
| --- | --- |
| `mdpress_list_templates` | Find installed templates, revisions and the default selection. |
| `mdpress_render` | Render a project file offline, creating new files beside it. Existing outputs are protected. |

> Use mdpress to render my brief with the approved Report template. Save the PDF and Word versions as brief-r2 and tell me which revision you used.

## Keep the team on the same revision

```sh
mdpress templates new corporate --from report
mdpress templates default corporate
mdpress templates list
mdpress templates export corporate -o corporate.zip
mdpress render brief.md -t corporate@1 -f pdf,docx --offline
```

On another machine, run `mdpress templates import corporate.zip` once. For a later revision, use `mdpress templates import corporate.zip --update` to keep the existing ID. A pinned render such as `corporate@1` stops if the installed revision has changed.

For a shared Git catalog, set `MDPRESS_TEMPLATES_DIR` to a dedicated checkout and run `mdpress templates sync` explicitly. See [catalog setup, updates and reproducible builds](docs/templates.md).

## More options

- [Document variables](docs/variables.md) work in running headers, footers, paragraphs and tables. YAML also accepts `title`, `subtitle`, `author`, `date`, `toc` and `cover`.
- `--toc`, `--no-toc`, `--cover` and `--no-cover` override document preferences. The web form's automatic setting honors the source.
- [Mermaid diagrams](docs/mermaid.md) can be embedded as PNGs with `--mermaid` and the optional local Mermaid CLI. For offline use, prepare a local PNG first.
- Set interface language with `--lang it`, the web selector, or `"language": "it"` in `~/.config/mdpress/config.json`. Document language is a template setting. English and Italian are supported.
- User templates live under `~/.config/mdpress/templates/`. Set `MDPRESS_HOME` to isolate settings and templates.

## Build from source

Install Git and the [required tools](#installation). Run the same commands in PowerShell or a Unix shell.

```sh
git clone https://github.com/pietrax/mdpress.git
cd mdpress
npm ci
npm run build
node bin/mdpress.js doctor
node bin/mdpress.js render assets/sample.md -t report -f pdf,docx --offline
node bin/mdpress.js serve
```

For development, run `npm run typecheck`, `npm run check:lang` and `npm test`. Use `npm run dev -- render assets/sample.md` to run the CLI directly from TypeScript. Translations are in `src/i18n/locales/` with English as the reference.

[Release guide](docs/releasing.md) · [MIT license](LICENSE)
