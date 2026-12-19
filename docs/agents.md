# Give Codex or Claude Code a document workflow

The bundled [mdpress skill](../skills/mdpress/SKILL.md) teaches both clients to select an installed template, keep revisions separate, render offline and check the outputs. The same instructions work through the command line or the [MCP server](mcp.md). They contain no credentials or company data.

## Install in one project

Start at the root of the project where the assistant should use mdpress. Set `MDPRESS_DIR` to an absolute path to the mdpress checkout or unpacked release. For Homebrew, use `MDPRESS_DIR="$(brew --prefix mdpress)/libexec"`.

Run the block for your client. These commands create a new skill directory and stop if a copy already exists.

**Codex**

```sh
mkdir -p .agents/skills
mkdir .agents/skills/mdpress && cp -R "$MDPRESS_DIR/skills/mdpress/." .agents/skills/mdpress/
```

**Claude Code**

```sh
mkdir -p .claude/skills
mkdir .claude/skills/mdpress && cp -R "$MDPRESS_DIR/skills/mdpress/." .claude/skills/mdpress/
```

**Windows PowerShell**

Choose the destination for your client and replace the example path with the extracted installation folder.

```powershell
$mdpressDir = 'C:\Tools\mdpress-1.1.0'
$dest = '.agents\skills\mdpress'  # For Claude Code, use '.claude\skills\mdpress'
if (Test-Path -LiteralPath $dest) { throw 'Skill already installed' }
New-Item -ItemType Directory -Path $dest -ErrorAction Stop | Out-Null
Copy-Item "$mdpressDir\skills\mdpress\*" -Destination $dest -Recurse -ErrorAction Stop
```

Open the trusted project in a new session. Check that the client can run `mdpress doctor` or connect to MCP. Try the following with a real source file in the project.

> Use mdpress to turn reports/status.md into a PDF and an editable Word document. Select the current Report template, include a table of contents and save the two files as status-r1. Tell me which template revision you used and flag any missing images.

For a personal installation, use the respective folder under your home directory. To update, review the differences before replacing an existing skill.

- [Codex skill discovery](https://developers.openai.com/codex/skills/)
- [Claude Code skill discovery](https://code.claude.com/docs/en/skills)
