---
name: docamole
description: Use Docamole (formerly mdpress) to render Markdown as branded PDF or editable DOCX files with an installed team template. Use when the user requests Docamole, its template catalog, or a branded export in a project that uses Docamole.
---

# Render a document with Docamole

Keep the Markdown as the editable source. When the user supplies a source document, preserve it unless they ask for edits. Respect the requested formats, language, template and destination.

1. Use `docamole_list_templates` when connected through MCP. For CLI access use `docamole doctor` and `docamole templates list`. Match the requested slug and revision. If none was specified, use the configured default. A failed revision check means the installed template has changed. Report it before substituting a different revision.
2. When authoring Markdown, use YAML fields `title`, `subtitle`, `author`, `date`, `cover` and `toc` as needed. Put actual customer or project fields under `variables`. Use `{{client}}` in prose and `{client}` in a template header or footer. Keep dates, codes and leading zeros quoted. Leave unknown facts out.
3. For MCP, call `docamole_render` with a project-relative file path, e.g. `{"file":"reports/brief.md","template":"report@1","formats":["pdf","docx"],"output":"brief-r2"}`. Use a fresh basename when prior outputs should be kept. MCP always renders offline.
4. For CLI, a corresponding command is `docamole render reports/brief.md -t report@1 -f pdf,docx --offline -o reports/brief-r2`. CLI output can replace existing files. Check paths first. Offline mode accepts local PNG or JPEG files under the source folder. If an asset is rejected, report it and keep offline mode unless the user approves an online render. Only render trusted diagrams with `--mermaid`.
5. Check every requested output, any warnings and unresolved placeholders. Inspect long tables, headers and final page breaks when a viewer is available. Report paths, template revision and any unverified details.

For a legacy mdpress connection, use the advertised `mdpress_list_templates` and `mdpress_render` names with the same arguments. The CLI alias is `mdpress`.

The project may provide `DOCAMOLE_TEMPLATES_DIR` (formerly `MDPRESS_TEMPLATES_DIR`) for a shared catalog. A render does not require updating templates, changing defaults or publishing files.
