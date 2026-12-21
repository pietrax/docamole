# Share and version templates

A template is a folder containing `template.json` and an optional `logo.png`, `logo.jpg` or self-contained `logo.svg`. The desktop app, CLI and local web editor share a catalog. A template can also have a `fonts/` folder.

## Bundle fonts with a template

In Desktop 3.0.0-alpha.4 or later, open a writable template and choose **Add font files**. Select the static TrueType faces and their license texts together. Choose the included family names for the body, headings and code, then save. **Justify body text** aligns paragraphs to both margins while keeping headings, tables, headers and footers in their own alignment.

The editor saves file changes immediately. Replacing the bundle replaces the whole set, so select every face and license you want to keep. Export the ZIP as usual. Upgrade everyone on the team before sending the new revision. Older apps may ignore or discard these files.

Docamole uses the files locally for previews and PDF export. Word documents include complete font faces so editors that support embedded fonts can use them for new text. Families without attached files still depend on the fonts available on the recipient’s machine.

When maintaining a template in Git, put the files in `fonts/` beside `template.json`. This example shows the relevant fields of the manifest.

```json
{
  "fonts": {
    "body": "Example Sans",
    "heading": "Example Sans",
    "mono": "Example Mono",
    "files": ["ExampleSans-Regular.ttf", "ExampleSans-Bold.ttf", "ExampleMono-Regular.ttf", "LICENSE.txt"]
  },
  "blocks": { "justify": true }
}
```

Include only fonts you may redistribute and embed in editable documents. Provide a separate static `.ttf` for each style you use (regular, bold, italic and bold italic). Use unique file names without directory prefixes. Variable fonts, restricted embedding and duplicate styles in the same family are rejected. The bundle allows 24 files totaling up to 3 MiB uncompressed, with at most 2 MiB per font and 64 KiB per UTF-8 `.txt` license. Team also limits the complete ZIP to 3 MiB.

## Pick an approved revision

```sh
docamole templates new corporate --from report --name "Corporate"
docamole templates list
docamole templates show corporate
docamole render proposal.md -t corporate@1 -f pdf,docx
```

A new or duplicated template starts at revision 1. Older files without a revision also load as revision 1. Saving an edit, uploading a logo or changing the font bundle advances the revision. The separate `schemaVersion` field identifies the format of the JSON file.

Use `-t corporate` to follow the installed version or `-t corporate@1` to require revision 1. A pin checks the locally installed revision before rendering. If it differs, the command fails. You can also use an eight-character template ID in place of its slug. Set `docamole templates default corporate@1` to retain the pin across commands, or `docamole templates default corporate` to follow updates.

## Send an update as a ZIP

On the author’s machine, export the approved revision.

```sh
docamole templates export corporate -o corporate.zip
```

On the recipient’s machine, install the first copy and update it explicitly on later releases.

```sh
# First delivery
docamole templates import corporate.zip

# Subsequent delivery
docamole templates import corporate.zip --update
```

Ordinary import keeps both copies when the slug already exists, e.g. `corporate-2`. An explicit update selects the existing user template by exact slug, retains its local ID and replaces the template, logo and font bundle. The update refuses built-ins, unknown slugs, missing declared logos and older revisions. An identical update at the same revision has no effect. If different authors used the same revision number for different content, an explicit update assigns the next revision locally. Keep a single publishing catalog to avoid these conflicts. Archive the previous ZIP before updating if you need to reproduce older documents.

## Use a team Git repository

Create a dedicated, trusted repository with one top-level folder for each template, for example `corporate/template.json` and `corporate/logo.svg`. Keep just the catalog in that repository. Give people and agents that only generate documents read-only access to the remote.

Set `TEAM_REPO` to the Git URL of the team repository for the initial clone.

```sh
git clone "$TEAM_REPO" "$HOME/brand-templates"
export DOCAMOLE_TEMPLATES_DIR="$HOME/brand-templates"
docamole templates list
docamole templates sync
docamole serve
```

Set `DOCAMOLE_TEMPLATES_DIR` in each process that should see the team collection. It replaces the user template path, normally `~/.config/docamole/templates`. Built-ins remain available. Language and default-template settings stay in the local `config.json`. Set `DOCAMOLE_HOME` separately to isolate those settings between projects.

A maintainer edits the templates, commits the changed files and submits them for review through the team's usual Git workflow. When editing files manually, keep the same ID and increase `revision` whenever the template, logo, fonts or licenses change.

Run `docamole templates sync` explicitly after approval. The command needs Git, an existing checkout with a configured upstream branch, a clean working tree and working Git credentials. It fetches the upstream, checks the template files, referenced logos and fonts, then fast-forwards the branch and prints the commit ID. It refuses subdirectories of another project, divergent or unpublished local commits, symlinks, submodules and empty catalogs. It never pushes changes. Rendering does not invoke Git.

For reproducible builds, keep the Git commit ID alongside the source and use a separate checkout at that exact commit with `DOCAMOLE_TEMPLATES_DIR`. The revision number only identifies the edition chosen by the author. A commit records the complete catalog at that point in time.
