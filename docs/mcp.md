# Use Docamole from an AI assistant

Give an assistant two tools to discover installed templates and turn an existing
Markdown file into new PDF and Word documents. The client starts `docamole mcp`
over standard input and output. It does not need a web server, port or API key.

## Connect from Docamole Desktop

In Desktop 3.0.0 or later, open **MCP**. The app includes the server, document tools and runtime. It can stay open while your assistant uses it.

1. Choose a dedicated project folder containing Markdown files. The server can render files in its subfolders and write new PDF and Word files beside their sources. Keep unrelated documents outside the folder.
2. Select **Test local server** to check that the installed app responds with the two expected tools.
3. Pick your client. Copy the generated settings and keep existing server entries intact.
   - **[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers)** — Open Settings → Developer → Edit Config. Add the Docamole entry under `mcpServers` or paste the entire JSON into an empty file. Save, quit Claude and reopen it.
   - **[ChatGPT Desktop](https://developers.openai.com/codex/mcp/)** — In Settings → MCP servers, add a server named `docamole` using STDIO. Copy the command and each argument separately, save and restart. Use `/mcp` to check the connection where supported.
   - **Codex** — Add or update the generated `[mcp_servers.docamole]` table in `~/.codex/config.toml`. Clients on the same Codex host share this configuration.
4. Ask the assistant to list templates. Review each tool request before approving it. The client can see template details, relative output paths and warnings. To use a different project or move the app, regenerate and replace that entry.

ChatGPT web uses a separate connection. For workspaces that allow custom MCP servers, the [Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) explains how to connect an authorized tunnel client to the same stdio command. Keep credentials outside Docamole. The desktop app does not open a public port or set up a tunnel.

## Connect from the CLI

Run `docamole doctor` in the same environment first. Keep Node.js, Pandoc
and Typst on the client's PATH. When using a source checkout, build once with
`npm run build` and run `node` with the absolute path to `bin/docamole.js` and
`mcp` as separate arguments.

## Upgrading from mdpress

You can keep your existing `mdpress mcp` command and tool permissions.
If you moved the app, update any absolute paths in your client. The
launcher determines the server identity and the two tools shown to the client.

| Launcher | Server | Tools |
| --- | --- | --- |
| `docamole mcp` or `node bin/docamole.js mcp` | `docamole` | `docamole_list_templates`, `docamole_render` |
| `mdpress mcp` or `node bin/mdpress.js mcp` | `mdpress` | `mdpress_list_templates`, `mdpress_render` |

Both launchers accept calls with either prefix. To switch, update the existing
registration, review client permissions for the new tool names and restart the
client. Register the server once to avoid duplicate tools.

## Install the MCP bundle

For clients that support MCP bundles, look for `docamole-2.0.0.mcpb` and its matching `.sha256` file in the [2.0.0 release assets](https://github.com/pietrax/docamole/releases/tag/v2.0.0). The registry name is `io.github.pietrax/docamole`.

The bundle includes the server and JavaScript packages. The client still needs Node.js 24+, Pandoc 3.1.2+ and Typst 0.12+ on its PATH. Verify the download before opening it in the client.

```sh
shasum -a 256 -c docamole-2.0.0.mcpb.sha256
```

On Windows use `Get-FileHash .\docamole-2.0.0.mcpb -Algorithm SHA256` and compare the result with the checksum. Choose a trusted project folder when prompted. The server reads Markdown there and writes new files alongside the source. Ask your assistant to list templates before rendering a document.

If the client already runs Docamole through the bundle, skip manual registration below.

## Connect a client

### Codex

In a trusted project, add this table to `.codex/config.toml`. Replace the
example working directory with the absolute path to your project.

```toml
[mcp_servers.docamole]
command = "docamole"
args = ["mcp"]
cwd = "/path/to/project"
```

On Windows, a client that starts executables directly can run the JavaScript
entry point with Node.js. This also works for an extracted release. Replace
both paths with the actual installation and project directories.

```toml
[mcp_servers.docamole]
command = "node"
args = ["C:/Tools/docamole/bin/docamole.js", "mcp"]
cwd = "C:/Work/Review"
```

For a user-wide setup that follows the client's working directory instead,
run `codex mcp add docamole -- docamole mcp`. See the
[Codex MCP configuration guide](https://developers.openai.com/codex/mcp/).

### Claude Code

Run the following command at the project root. The default local scope keeps
this registration private to your account in this project.

```sh
claude mcp add --env DOCAMOLE_MCP_ROOT="$PWD" --transport stdio docamole -- docamole mcp
```

For a Windows release in `C:\Tools\docamole`, use PowerShell.

```powershell
claude mcp add --env "DOCAMOLE_MCP_ROOT=$PWD" --transport stdio docamole -- node "C:\Tools\docamole\bin\docamole.js" mcp
```

See the [Claude Code MCP guide](https://code.claude.com/docs/en/mcp).

## Try a review workflow

Save the [document variables example](variables.md) as `review.md` in the
project. Try this in a new assistant session.

> List the Docamole templates. Render review.md with the current technical
> template pinned to its revision, in both PDF and Word. Use review-v1 as the
> output base name and tell me where to find the files and any warnings.

1. `docamole_list_templates` accepts `{}`. Its result includes the default and
   the available slugs, IDs, revisions, names, descriptions and languages.
2. `docamole_render` accepts an object like this when Technical is at revision 1.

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

- The server uses `DOCAMOLE_MCP_ROOT` first, then `MDPRESS_MCP_ROOT` for
  compatibility, then its working directory. Pick a trusted project and keep it stable during
  rendering. The client cannot change this root through tool arguments.
- Use project-relative paths such as `reports/monthly.md`. The server accepts
  either slash direction and returns forward slashes on every platform.
  Only regular `.md` and `.markdown` files are accepted. Input paths cannot
  contain parent references, hidden components, symbolic links or directory
  junctions. Source files with multiple hard links are rejected.
- For portability, file and output names cannot include drive letters, UNC
  paths, Windows device names such as `NUL` or `COM1`, special characters
  reserved by Windows, or a trailing dot or space.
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
