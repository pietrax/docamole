# Docamole Desktop

Docamole Desktop 3.0.0-alpha.4 is a [development preview](#build-and-test-from-source) for macOS (Apple silicon and Intel) and Windows (x64).

Extract the ZIP. On Mac, move `Docamole.app` to Applications and open it. On Windows, keep the folder together and open `Docamole.exe`. The app includes everything needed for local PDF and Word export, including Pandoc and Typst. A template can include its own fonts for preview, PDF and editable Word documents. No system font installation is required for those families.

## Convert a report

1. In **Files**, drop `.md` or `.markdown` files or click **Choose files**. You can add 200 at a time. Try [fleet.md](../examples/fleet/fleet.md) with [availability.png](../examples/fleet/availability.png) beside it.
2. Select a template such as **Report**. Choose PDF, editable Word or both. The batch uses the displayed template revision.
3. Keep **Next to each source file** or click **Change** to select a folder. Click **Convert**, then click a result to reveal it in your file manager.

Docamole preserves your originals. The sample folder already contains both outputs, so the new pair gets the next available number, `fleet (2).pdf` and `fleet (2).docx`. If a file fails, **Convert** retries only unfinished files.

Desktop always uses [offline rendering](offline.md). Files and pasted text support common HTML formatting, line breaks inside tables and explicit page breaks. Docamole leaves the original file alone. It displays unsupported commands as text and flags the result for review. Keep PNG or JPEG images under the Markdown folder and use relative paths. Remote images are rejected. Export diagrams to PNG first.

## Share a template privately

Use a folder shared through OneDrive, Dropbox or iCloud Drive. The sync service manages access. Docamole reads a local ZIP of up to 3 MiB containing the layout, optional logo and any [bundled fonts and licenses](templates.md#bundle-fonts-with-a-template).

1. In **Templates**, create **Weekly Report**, save the design and choose **Export**. Put `weekly-report.zip` in the shared folder and give teammates read access.
2. Each teammate makes the ZIP available locally, selects it with **Team → Choose ZIP…**, reviews its name and revision, then chooses **Add to Templates**. The installed copy works offline.
3. To publish changes, edit the original template, save it and export the new revision to the same path. Archive older ZIPs separately for reproducibility.
4. After the folder syncs, teammates choose **Team → Check for updates**, review the revision change and select **Update template**. Checks are manual.

Docamole refuses downgrades, changes to the template ID or slug, and different content under the same revision. It protects local edits, so duplicate the template before customizing it. **Disconnect** leaves the installed template and your documents in place.

## Other ways to share

- **Public templates** can use a direct HTTPS link such as `https://example.com/team/weekly-report.zip`. Anyone with the link can download the ZIP. Use a public hostname without credentials, query strings or fragments. In **Team**, paste the link and choose **Preview template** before installing. The same 3 MiB limit applies.
- **Private transfers** can use **Templates → Import .zip** and **Update from .zip** for later [revisions](templates.md), without connecting a source.

## Build and test from source

Use Node.js 24+, npm, Pandoc 3.1.2+ and Typst 0.12+ when running from source. Internet access is needed at build time for dependencies, Electron and pinned tool archives. On Windows, packaging also requires Rust 1.92+ and the MSVC x64 build tools. Run these commands from the repository root.

```sh
npm ci
npm run desktop:setup
npm run desktop:test
npm run desktop
```

`desktop:test` builds the app and checks the UI, file queue, template updates and desktop bridge. Rendering tests require Pandoc and Typst. After closing the app, run `npm run desktop:package` on the target platform. It creates a ZIP, extracts it into a temporary directory and starts the extracted app with an isolated profile and an empty tool search path. It checks the UI, catalog, thumbnail and pasted text, then converts a sample into PDF and Word. The ZIP and its `.zip.sha256` checksum appear in `release/desktop/` after these checks pass.

The [packager](../desktop/tools.mjs) verifies each archive with SHA-256 before extraction. It includes [Pandoc 3.14](https://github.com/jgm/pandoc/releases/tag/3.14) and [Typst 0.15.1](https://github.com/typst/typst/releases/tag/v0.15.1) as separate executables. The Windows build links the C runtime into Typst. Licenses, notices and the Pandoc source archive are in `Contents/Resources/third-party` on macOS and `resources/third-party` on Windows.

The [Desktop preview workflow](../.github/workflows/desktop.yml) keeps test builds for seven days and publishes no release. Preview releases such as [3.0.0-alpha.1](https://github.com/pietrax/docamole/releases/tag/desktop-v3.0.0-alpha.1) attach the verified `-notarized` Mac ZIPs and the Windows ZIP from one run, with their checksums. Windows builds are unsigned. Mac artifacts ending in `-preview` are ad hoc builds. For distribution, use only the `-notarized` artifacts produced by the [Apple signing jobs](apple-signing.md).
