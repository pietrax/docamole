<p align="center">
  <img src="assets/brand/docamole.png" width="108" alt="Docamole, a smiling avocado holding a document">
</p>
<h1 align="center">Docamole 3.0</h1>
<p align="center"><strong>Turn Markdown into editable Word documents and branded PDFs.</strong></p>
<p align="center">
  <a href="https://docamole.dev/?utm_source=github&amp;utm_medium=referral&amp;utm_campaign=docamole_3#playground">Try it in your browser</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#keep-the-team-on-the-same-revision">Team templates</a> ·
  <a href="#automate-a-report-on-github">GitHub Action</a> ·
  <a href="#use-with-agents">AI agents</a>
</p>

## Download Docamole Desktop

**3.0.0** · Stable for macOS and Windows · [Setup instructions](#desktop-app)

| Download | Checksum |
| --- | --- |
| **[↓ Mac · Apple silicon (ZIP)](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-macos-arm64-notarized.zip)** | [SHA-256](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-macos-arm64-notarized.zip.sha256) |
| **[↓ Mac · Intel (ZIP)](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-macos-x64-notarized.zip)** | [SHA-256](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-macos-x64-notarized.zip.sha256) |
| **[↓ Windows · x64 (ZIP)](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-windows-x64.zip)** | [SHA-256](https://github.com/pietrax/docamole/releases/download/desktop-v3.0.0/docamole-3.0.0-windows-x64.zip.sha256) |

Both Mac apps are signed and notarized. Windows may show a SmartScreen warning because the app is unsigned. [Release notes and checksums](https://github.com/pietrax/docamole/releases/tag/desktop-v3.0.0)

**Stable CLI and integrations · 2.0.0**

[↓ Windows ZIP](https://github.com/pietrax/docamole/releases/download/v2.0.0/docamole-2.0.0.zip) · [↓ Linux and macOS tar.gz](https://github.com/pietrax/docamole/releases/download/v2.0.0/docamole-2.0.0.tar.gz) · [↓ MCP bundle](https://github.com/pietrax/docamole/releases/download/v2.0.0/docamole-2.0.0.mcpb) · [Release notes and checksums](https://github.com/pietrax/docamole/releases/tag/v2.0.0)

## See it in action

Drop a batch of Markdown files into Desktop, pick a template and export both formats on your computer. Set your logo, fonts, colors, headers and footers once, then share the template with your team.

![A Markdown fleet report becomes a PDF and an editable Word document](docs/media/docamole.gif)

[Markdown source](examples/fleet/fleet.md) · [PDF](examples/fleet/fleet.pdf) · [Word](examples/fleet/fleet.docx) · [Template ZIP](examples/fleet/fleet.zip) · [Reproduce the example](#try-a-report)

Want to try a few lines first? The [browser playground](https://docamole.dev/#playground) handles basic Markdown, downloads Word files and uses the browser’s print dialog for PDF. No account or installation is required.

## Installation

### Desktop app

Desktop runs on macOS and Windows. On Linux, use the [CLI and local web editor](#cli-and-local-web-editor).

**The [Desktop downloads](#download-docamole-desktop) include Pandoc and Typst.** Check the ZIP against its matching [SHA-256 file](https://github.com/pietrax/docamole/releases/tag/desktop-v3.0.0) and extract it. You can export PDFs and Word documents offline from the first launch.

- **Mac** — Move `Docamole.app` to Applications and open it.
- **Windows** — Extract into a dedicated writable folder and launch `Docamole.exe`.

Starting with **3.0.0**, open [Updates](docs/desktop.md#update-the-app) to check for new versions or [MCP](docs/mcp.md#connect-from-docamole-desktop) to set up Claude Desktop, ChatGPT or Codex. Earlier previews require a one-time manual upgrade.

To test a development build, sign in to GitHub, open a [successful run](https://github.com/pietrax/docamole/actions?query=workflow%3A%22Desktop+preview%22+branch%3Afeature%2Fv3-desktop+is%3Asuccess) and scroll to **Artifacts**. Choose `docamole-macos-arm64-notarized` for Apple silicon, `docamole-macos-x64-notarized` for Intel or `docamole-windows-x64-preview` for Windows. GitHub keeps these test builds for seven days. If they have expired, [build from source](#build-from-source).

### CLI and local web editor

The [stable 2.0.0 release archives](https://github.com/pietrax/docamole/releases/tag/v2.0.0) include the CLI, web editor, JavaScript dependencies and examples. Keep the extracted folder together. These archives require [Node.js](https://nodejs.org/en/download) 24+, Pandoc and Typst. They do not include the desktop app.

<details>
<summary><strong>macOS with Homebrew</strong> · Install the CLI and its dependencies</summary>

```sh
brew tap pietrax/docamole https://github.com/pietrax/docamole.git
brew install pietrax/docamole/docamole
docamole doctor
```

</details>

<details>
<summary><strong>Windows with PowerShell</strong> · Install tools and extract the ZIP</summary>

Use WinGet to install any missing tools for the CLI. Desktop already includes the document tools.

```powershell
winget install -e --id JohnMacFarlane.Pandoc
winget install -e --id Typst.Typst
winget install -e --id OpenJS.NodeJS.LTS
```

Download [docamole-2.0.0.zip](https://github.com/pietrax/docamole/releases/download/v2.0.0/docamole-2.0.0.zip) and open a new PowerShell window in the download folder.

```powershell
Expand-Archive .\docamole-2.0.0.zip -DestinationPath .
cd .\docamole-2.0.0
$env:Path = "$PWD;$env:Path"
docamole.cmd doctor
docamole.cmd render .\assets\sample.md -t report -f pdf,docx --offline -o sample
```

</details>

<details>
<summary><strong>Linux or macOS</strong> · Extract the tarball</summary>

Download [docamole-2.0.0.tar.gz](https://github.com/pietrax/docamole/releases/download/v2.0.0/docamole-2.0.0.tar.gz) and run these commands in the download folder.

```sh
tar -xzf docamole-2.0.0.tar.gz
cd docamole-2.0.0
export PATH="$PWD:$PATH"
docamole doctor
docamole render assets/sample.md -t report -f pdf,docx --offline -o sample
```

</details>

The ZIP and tarball examples create `sample.pdf` and `sample.docx`. To use `docamole` in future sessions, add the extracted folder to your user `PATH`. [Upgrading from mdpress?](#upgrading-from-mdpress)

## Try a report

### Recreate the fleet example in Desktop

1. Save [fleet.md](examples/fleet/fleet.md) and its chart [availability.png](examples/fleet/availability.png) in the same folder. Download [fleet.zip](examples/fleet/fleet.zip) and leave it zipped.
2. In **Templates → Import .zip**, open `fleet.zip`. Select **Fleet operations** and click **Use template**.
3. In **Files**, drop `fleet.md` or click **Choose files**. Leave **PDF** and **Word** selected and click **Convert (1)**.
4. Click a result to reveal it in Finder or File Explorer. By default, Desktop saves both outputs beside the source. If they already exist, it creates numbered copies such as `fleet (2).pdf` and `fleet (2).docx`.

You can add up to 200 `.md` or `.markdown` files at a time. The whole batch uses the displayed template revision. Use **Change** to choose a single output folder. If a file fails, click **Convert** again to retry only unfinished files.

Desktop renders [offline](docs/offline.md). It converts common HTML formatting and page breaks automatically. Keep PNG and JPEG images inside the document folder or its subfolders and use relative paths. For text without local images, try **Paste text**.

### Write your own brief with the CLI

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

This creates `brief.pdf` and `brief.docx` next to the source. Use `-o reviews/brief-r2` for a new revision. The CLI replaces files with the same output name. With `--offline`, Docamole rejects remote images and raw markup. Without it, the CLI can fetch remote images. In both modes, local images must use relative paths inside the document folder, and rendering cannot read other files on your computer.

[Run the fleet example from the CLI](examples/fleet/) to reproduce the animation with its custom template.

## Design your template

In Desktop, open **Templates**. For the local web editor, run `docamole serve --offline` and open [127.0.0.1:4321](http://127.0.0.1:4321).

1. Duplicate **Standard**, **Letter**, **Report** or **Technical**.
2. Choose fonts and colors, add a PNG, JPEG or self-contained SVG logo, and configure the cover, running header and footer. Use `{client}` or `{protocol}` for the custom fields in the brief above.
3. Click **Save**. Choose **Use template** in Desktop to return to your files, or **Set as default** to reuse the template for future conversions.

In Desktop, [include static TrueType fonts and their licenses in the template](docs/templates.md#bundle-fonts-with-a-template) to share the same typefaces without installing them. Choose **Justify body text** for justified paragraphs in PDF and Word. **Word edits stay in the exported document.** Apply them to the Markdown source if you want them in the next PDF or Word export.

## Keep the team on the same revision

### Shared folders and public links in Desktop

In **Templates**, export your design as a ZIP. Each teammate can connect multiple templates in **Team** and use the installed copies offline.

| Source | How to connect |
| --- | --- |
| Private shared folder | Save the ZIP in OneDrive, Dropbox or iCloud Drive. Give the team read access. Once the file is available locally, select **Team → Choose ZIP…**. |
| Public HTTPS link | Paste a direct ZIP URL in **Team** and click **Preview template**. Try `https://docamole.dev/gallery/studio/template.zip` for Grove Studio. |

Review the name and revision, then choose **Add to Templates**. To publish an update, save a new revision and replace the ZIP at the same path or URL. Each teammate chooses when to **Check for updates** and **Update template**.

Each template ZIP can be up to 3 MiB. Public links must work without sign-in, query strings or fragments. See the [Desktop guide](docs/desktop.md) for private sharing and handling local edits.

### ZIP files and Git with the CLI

Create a template from **Report**, export it for your team and pin the render to revision 1.

```sh
docamole templates new corporate --from report
docamole templates default corporate
docamole templates list
docamole templates export corporate -o corporate.zip
docamole render brief.md -t corporate@1 -f pdf,docx --offline -o brief-corporate
```

On another computer, run `docamole templates import corporate.zip` once. For later revisions, use `docamole templates import corporate.zip --update` to keep the existing ID. A pinned render such as `corporate@1` stops if the installed revision has changed.

For a [shared Git catalog](docs/templates.md), set `DOCAMOLE_TEMPLATES_DIR` to a dedicated checkout and run `docamole templates sync` explicitly.

## Automate a report on GitHub

Commit `brief.md` to the root of your repository. After checkout on an Ubuntu x64 runner, add this step to your workflow.

```yaml
- uses: pietrax/docamole@action-v1
  with:
    input: brief.md
    template: report
    formats: pdf,docx
```

See the [complete GitHub Action workflow](https://github.com/pietrax/docamole/blob/main/docs/github-action.md) to save the generated files as a downloadable artifact.

## Use with agents

Install the [Docamole skill for Codex or Claude Code](docs/agents.md) in your project.

```sh
npx skills add pietrax/docamole --skill docamole
```

The skill provides instructions. For rendering, give your assistant access to the [local CLI](#cli-and-local-web-editor) or [connect an MCP client](docs/mcp.md). The local `docamole mcp` server exposes two tools over stdio.

| Tool | Purpose |
| --- | --- |
| `docamole_list_templates` | Find installed templates, revisions and the default selection. |
| `docamole_render` | Render a project file offline, creating new files beside it. Existing outputs are protected. |

> Use Docamole to render my brief with the approved Report template. Save the PDF and Word versions as brief-r2 and tell me which revision you used.

## More options

- [Document variables](docs/variables.md) work in running headers, footers, paragraphs and tables. YAML also accepts `title`, `subtitle`, `author`, `date`, `toc` and `cover`.
- `--toc`, `--no-toc`, `--cover` and `--no-cover` override document preferences. The web form's automatic setting honors the source.
- [Mermaid diagrams](docs/mermaid.md) can be embedded as PNGs with `--mermaid` and the optional local Mermaid CLI. For offline use, prepare a local PNG first.
- Set interface language with `--lang it`, the web selector, or `"language": "it"` in `~/.config/docamole/config.json`. Document language is a template setting. English and Italian are supported.
- User templates live under `~/.config/docamole/templates/`. Set `DOCAMOLE_HOME` to isolate settings and templates.

## Upgrading from mdpress

Docamole was previously called mdpress. You can keep your templates, settings and scripts.

- The CLI archives include both `docamole` and `mdpress`. Replace old paths in PATH or client settings if you moved the app. For Homebrew, [unlink the old formula first](docs/releasing.md#switch-an-existing-homebrew-installation).
- Fresh installs use `~/.config/docamole`. If only `~/.config/mdpress` exists, Docamole uses that profile in place. If both exist, choose one explicitly with `DOCAMOLE_HOME` or leave the new default.
- `DOCAMOLE_HOME`, `DOCAMOLE_TEMPLATES_DIR` and `DOCAMOLE_MCP_ROOT` take precedence over their `MDPRESS_*` equivalents.
- Existing MCP clients can keep running `mdpress mcp` to discover the original tool names. [New configurations](docs/mcp.md) use `docamole mcp`. The [bundled skill](docs/agents.md) is now called `docamole`.

## Build from source

Use Git, Node.js 24+, npm, Pandoc and Typst. Use the release tag to build the same version as the downloads above.

```sh
git clone --branch desktop-v3.0.0 https://github.com/pietrax/docamole.git
cd docamole
npm ci
```

**Desktop on macOS or Windows**

```sh
npm run desktop:setup
npm run desktop:test
npm run desktop
```

After closing the app, run `npm run desktop:package` on the target platform. Find the ZIP and checksum in `release/desktop/`. Local Mac builds use ad hoc signatures. The [protected signing workflow](docs/apple-signing.md) produces the notarized downloads.

**CLI and local web editor**

```sh
npm run build
node bin/docamole.js doctor
node bin/docamole.js render assets/sample.md -t report -f pdf,docx --offline
node bin/docamole.js serve --offline
```

For development, run `npm run typecheck`, `npm run check:lang` and `npm test`. Use `npm run dev -- render assets/sample.md` to run the CLI directly from TypeScript. Translations are in `src/i18n/locales/` with English as the reference.

[Release guide](docs/releasing.md) · [MIT license](LICENSE)
