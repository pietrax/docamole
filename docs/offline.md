# Offline rendering

Use `--offline` to render a document without fetching remote images. The CLI requires local copies of Pandoc and Typst. Desktop includes both tools. [Bundled fonts](templates.md#bundle-fonts-with-a-template) work offline without installation.

```sh
docamole render report.md --offline -t report -f pdf,docx
```

For example, save this as `report.md` and place a PNG chart at `charts/q4.png`, relative to the Markdown file.

```markdown
---
title: Quarterly report
variables:
  client: Northwind
---

# Overview

Report for {{client}}.

![Availability by month](charts/q4.png)

[Methodology](https://example.com/methodology)
```

The chart is embedded. The methodology link stays clickable. Rendering does not open it. To verify the restriction, change the image target to `https://example.invalid/chart.png` and run the same command with a fresh output name. The command should fail before producing output.

Start the web interface with `docamole serve --offline` to enforce the policy for the whole session, including previews of your Markdown. Individual requests cannot turn it off.

## What the policy allows

| Input | Handling |
| --- | --- |
| Local images from a Markdown file | Existing PNG or JPEG under the document directory, including subdirectories. Use relative paths. |
| Web uploads and pasted text | Document images are rejected because the browser supplies no directory of associated files. The template logo remains available. |
| Template fonts | The template can supply static TrueType files. Docamole only reads the declared files and leaves system fonts unchanged. |
| Template logos | Local PNG, JPEG or self-contained SVG from the selected template. |
| Links and fenced code examples | Preserved. Opening a link later can contact another service. |
| Remote images, data URIs, absolute paths, parent directory references, symbolic links or unsupported image formats | Rejected, including references in captions, footnotes and display metadata. |
| Raw HTML, raw Typst, raw OpenXML and other raw markup in the document | Rejected. Put literal examples inside a standard code fence. |
| Mermaid | Code fences remain literal. Combining `--mermaid` with `--offline` fails. For diagrams, prepare a local PNG first. |

The MCP server always uses offline rendering.

### Desktop files and pasted text

Desktop alpha.2 and later first convert common formatting into structured document elements, including `<br>`, bold, italic and explicit page breaks. Comments are skipped. Unsupported instructions are shown as literal text with a review notice. The original file stays untouched. The same offline validation then checks the result, including images. Page breaks use a fixed output instruction for each format. The CLI and MCP continue to reject raw markup in offline mode.

### Desktop network settings

Starting with Desktop 3.0.0, the app checks for releases daily while running. Turn this off in **Updates** for manual checks only. [App updates](desktop.md#update-the-app) use docamole.dev and GitHub. Team template downloads and links to external guides also require a connection. The local MCP process does not check for updates. Your assistant may use its own network services.

## Without --offline

Standard rendering is less strict, but it still keeps a document inside its own folder, so you can render Markdown received from other people without exposing other files on your computer.

| Input | Handling |
| --- | --- |
| Local images | Existing PNG, JPEG, GIF or self-contained SVG under the document directory, with relative paths. Other local images are skipped with a warning and replaced by their alt text. |
| Remote images | Fetched over the network. Unreachable images are replaced by their alt text with a warning. |
| Raw Typst and other raw markup | Passed to the writer. Typst compiles in the private render folder and cannot read files outside it. |

## How it works

Pandoc parses Markdown once with [its sandbox enabled](https://pandoc.org/MANUAL.html#option--sandbox). Docamole inspects the parsed document, validates local image files and stages copies in a private folder. The writer consumes that checked JSON document with the sandbox enabled again. Only the title, subtitle, author and date pass through as Pandoc metadata. Docamole handles the cover, table of contents and custom variables separately. Source metadata cannot select templates or include other files.

The DOCX filter loads the staged images and cover logo directly into Pandoc’s media bag. Typst compiles with its project root set to the temporary folder.

The setting covers document rendering. It does not configure a system firewall, control other programs, or disable a separately requested Git synchronization. Use trusted templates and local tooling, and keep source files on a local disk. Avoid `--debug` for confidential documents because it retains intermediate files and images.
