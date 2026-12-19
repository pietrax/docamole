# Give Codex or Claude Code a document workflow

The bundled [Docamole skill](../skills/docamole/SKILL.md) teaches both clients to select an installed template, keep revisions separate, render offline and check the outputs. The same instructions work through the command line or the [MCP server](mcp.md). They contain no credentials or company data.

If you already installed the mdpress skill, it still works with the `mdpress` launcher. To switch, move the old skill outside the client's skills directory, install `docamole` below and update any explicit `$mdpress` references to `$docamole`. Review your [MCP registration](mcp.md#upgrading-from-mdpress) if applicable.

## Install in one project

Start at the root of the project where the assistant should use Docamole. Set `DOCAMOLE_DIR` to an absolute path to the Docamole checkout or unpacked release. For Homebrew, use `DOCAMOLE_DIR="$(brew --prefix docamole)/libexec"`.

Run the block for your client. These commands create a new skill directory and stop if a copy already exists.

**Codex**

```sh
mkdir -p .agents/skills
mkdir .agents/skills/docamole && cp -R "$DOCAMOLE_DIR/skills/docamole/." .agents/skills/docamole/
```

**Claude Code**

```sh
mkdir -p .claude/skills
mkdir .claude/skills/docamole && cp -R "$DOCAMOLE_DIR/skills/docamole/." .claude/skills/docamole/
```

**Windows PowerShell**

Choose the destination for your client and replace the example path with the extracted installation folder.

```powershell
$docamoleDir = 'C:\Tools\docamole-1.2.0'
$dest = '.agents\skills\docamole'  # For Claude Code, use '.claude\skills\docamole'
if (Test-Path -LiteralPath $dest) { throw 'Skill already installed' }
New-Item -ItemType Directory -Path $dest -ErrorAction Stop | Out-Null
Copy-Item "$docamoleDir\skills\docamole\*" -Destination $dest -Recurse -ErrorAction Stop
```

Open the trusted project in a new session. Check that the client can run `docamole doctor` or connect to MCP. Try the following with a real source file in the project.

> Use Docamole to turn reports/status.md into a PDF and an editable Word document. Select the current Report template, include a table of contents and save the two files as status-r1. Tell me which template revision you used and flag any missing images.

For a personal installation, use the respective folder under your home directory. To update, review the differences before replacing an existing skill.

- [Codex skill discovery](https://developers.openai.com/codex/skills/)
- [Claude Code skill discovery](https://code.claude.com/docs/en/skills)
