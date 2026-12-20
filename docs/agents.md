# Give Codex or Claude Code a document workflow

The bundled [Docamole skill](../skills/docamole/SKILL.md) teaches both clients to select an installed template, keep revisions separate, render offline and check the outputs. The same instructions work through the command line or the [MCP server](mcp.md). They contain no credentials or company data.

If you already installed the mdpress skill, it still works with the `mdpress` launcher. To switch, move the old skill outside the client's skills directory, install `docamole` below and update any explicit `$mdpress` references to `$docamole`. Review your [MCP registration](mcp.md#upgrading-from-mdpress) if applicable.

## Install with skills.sh

The skill tells your assistant how to use Docamole. Rendering requires [the local CLI](../README.md#installation) or a [configured MCP server](mcp.md). Both use Node.js 24+, Pandoc 3.1.2+ and Typst 0.12+.

From the root of your project, run the [skills CLI](https://skills.sh/docs/cli) with Git and `npx` available. Select Codex or Claude Code and choose project scope.

```sh
npx skills add pietrax/docamole --skill docamole
```

You can preview the available skills with `npx skills add pietrax/docamole --list`. To select a client on the command line, append `-a codex` or `-a claude-code` to the install command. Check your installation with `npx skills list`, then [try an export](#try-an-export).

## Install from a local copy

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
$docamoleDir = 'C:\Tools\docamole-2.0.0'
$dest = '.agents\skills\docamole'  # For Claude Code, use '.claude\skills\docamole'
if (Test-Path -LiteralPath $dest) { throw 'Skill already installed' }
New-Item -ItemType Directory -Path $dest -ErrorAction Stop | Out-Null
Copy-Item "$docamoleDir\skills\docamole\*" -Destination $dest -Recurse -ErrorAction Stop
```

## Try an export

Open a new session in your trusted project. Check that your assistant can run `docamole doctor` or access the MCP tools. Save this sample as `reports/status.md`, or use an existing Markdown file.

```markdown
# Fleet readiness

**96 of 100 vans** are ready. All 94 routes are covered.

## Next step

Ask maintenance for an update on the four remaining vans by 10:00.
```

Ask your assistant to generate the two files.

> Use Docamole to turn reports/status.md into a PDF and an editable Word document. Select the current Report template, include a table of contents and save the two files as status-r1. Tell me which template revision you used and flag any missing images.

For a personal installation, use the respective folder under your home directory. To update, review the differences before replacing an existing skill.

- [Codex skill discovery](https://developers.openai.com/codex/skills/)
- [Claude Code skill discovery](https://code.claude.com/docs/en/skills)
