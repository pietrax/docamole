# mdpress

**Your AI writes Markdown. Your team delivers branded PDF and Word documents.**

Design a template once in your browser. Apply it to a report from the command line, an AI assistant or the same local web app. Review an editable Word document and share a PDF with the same logo, typography, colors and page furniture.

![A Markdown fleet report becomes a PDF and an editable Word document](docs/media/mdpress.gif)

[Markdown source](examples/fleet/fleet.md) · [PDF](examples/fleet/fleet.pdf) · [Word](examples/fleet/fleet.docx) · [Template ZIP](examples/fleet/fleet.zip) · [Reproduce the example](examples/fleet/)

## Install on macOS

The project doubles as its own Homebrew tap. Use the full Git URL when adding it.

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

Use Node.js 22.12 or later, Pandoc 3.1.2 or later and Typst 0.12 or later. macOS is the tested platform.

```sh
brew install node pandoc typst
git clone https://github.com/pietrax/mdpress.git
cd mdpress
npm ci
npm run build
./bin/mdpress.js doctor
./bin/mdpress.js render assets/sample.md -t report -f pdf,docx --offline
./bin/mdpress.js serve
```

For development, run `npm run typecheck`, `npm run check:lang` and `npm test`. Use `npm run dev -- render assets/sample.md` to run the CLI directly from TypeScript. Translations are in `src/i18n/locales/` with English as the reference.

[Release guide](docs/releasing.md) · [MIT license](LICENSE)
