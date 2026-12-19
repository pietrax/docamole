# Use mdpress from an AI assistant

Give an assistant two tools to discover installed templates and turn an existing
Markdown file into new PDF and Word documents. The client starts `mdpress mcp`
over standard input and output. It does not need a web server, port or API key.

Run `mdpress doctor` in the same environment first. Keep the executable, Pandoc
and Typst on the client's PATH. When using a source checkout, build once with
`npm run build` and substitute the absolute path to `bin/mdpress.js` for
`mdpress` in the configuration.

## Connect a client

### Codex

In a trusted project, add this table to `.codex/config.toml`. Replace the
example working directory with the absolute path to your project.

```toml
[mcp_servers.mdpress]
command = "mdpress"
args = ["mcp"]
cwd = "/path/to/project"
```

For a user-wide setup that follows the client's working directory instead,
run `codex mcp add mdpress -- mdpress mcp`. See the
[Codex MCP configuration guide](https://developers.openai.com/codex/mcp/).

### Claude Code

Run the following command at the project root. The default local scope keeps
this registration private to your account in this project.

```sh
claude mcp add --env MDPRESS_MCP_ROOT="$PWD" --transport stdio mdpress -- mdpress mcp
```

See the [Claude Code MCP guide](https://code.claude.com/docs/en/mcp).

## Try a review workflow

Save the [document variables example](variables.md) as `review.md` in the
project. Start a new assistant session and ask:

> List the mdpress templates. Render review.md with the current technical
> template pinned to its revision, in both PDF and Word. Use review-v1 as the
> output base name and tell me where to find the files and any warnings.

1. `mdpress_list_templates` accepts `{}`. Its result includes the default and
   the available slugs, IDs, revisions, names, descriptions and languages.
2. `mdpress_render` accepts an object like this when Technical is at revision 1.

```json
{
  "file": "review.md",
  "template": "technical@1",
  "formats": ["pdf", "docx"],
  "output": "review-v1",
  "toc": false,
  "cover": true
}
```

The result contains project-relative output paths and warnings in both
`structuredContent` and the plain text content block. The binaries stay on disk.

```json
{"outputs":["review-v1.pdf","review-v1.docx"],"warnings":[]}
```

Only `file` is required. The defaults are PDF, the configured template and the
source filename stem. The optional `toc` and `cover` flags override the document
settings. Supply custom fields through the Markdown file's YAML `variables`.
A pinned revision must match the installed template. If it has changed, review
the new template before updating the pin.

## Boundaries

- The document root is `MDPRESS_MCP_ROOT` when set. Otherwise it is the server
  process's working directory. Pick a trusted project and keep it stable during
  rendering. The client cannot change this root through tool arguments.
- Use project-relative paths such as `reports/monthly.md`, with forward slashes.
  Only regular `.md` and `.markdown` files are accepted. Absolute paths, hidden
  components, parent references and symbolic links are rejected.
- Output files go beside the source. Supply a new base name without a path or
  extension to create a revision. The tool refuses existing destinations and
  requires a filesystem that supports hard links.
- Rendering always uses the [offline policy](offline.md). Store image assets
  locally. Convert diagrams to PNG before rendering. The configured template
  catalog remains available to the tools. Client-side AI processing and network
  access are governed separately by your client.
- Tool errors appear as `isError: true`. The process reserves stdout for
  newline-delimited JSON-RPC and stops after stdin closes and pending work
  finishes. It supports [per-request discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover)
  and [legacy initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle).
