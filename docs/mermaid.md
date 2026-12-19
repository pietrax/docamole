# Mermaid diagrams in PDF and Word

The CLI can turn a fenced diagram into a PNG embedded in the exported document. Keep the editable diagram source in Markdown. Without the `--mermaid` option, Docamole preserves the block as code.

## Setup

Install the optional [Mermaid CLI](https://github.com/mermaid-js/mermaid-cli) and check that `mmdc` is available on your path. It requires a working Chromium installation compatible with Puppeteer.

```sh
npm install -g @mermaid-js/mermaid-cli
mmdc --version
```

On Windows, run `npm.cmd install -g @mermaid-js/mermaid-cli` and check `where.exe mmdc.cmd`. Docamole finds the npm package beside the global shim or through a local `node_modules\.bin` on `PATH`. It launches the package's JavaScript entry point directly with Node, keeping diagram text out of the command shell. On macOS and Linux, Docamole runs the `mmdc` executable on `PATH`.

Save this example as `review.md`.

````markdown
# Approval process

```mermaid
flowchart LR
  Draft --> Review
  Review -->|Approved| Deliver
  Review -->|Changes requested| Draft
```
````

Generate both documents with the same template.

```sh
docamole render review.md -t technical -f pdf,docx --mermaid
```

## Supported inputs and limits

- Use a top-level code fence with three or more backticks or tildes. Put `mermaid` or `{.mermaid}` after the opening fence. Leave a blank line on each side of the block. Nested lists, quotes and extra fence attributes are outside this syntax.
- Each diagram runs through a local `mmdc` process with a 45-second timeout. If rendering fails, Docamole reports the diagram number and stops the export. For debugging, run `mmdc -i diagram.mmd -o diagram.png` on the contents of that block.
- Use trusted diagram sources. The renderer requests Mermaid's strict mode, but its browser may load resources referenced in a diagram. The option is incompatible with `--offline` and unavailable through MCP. For offline use, export a PNG separately and reference it as a relative Markdown image inside the document directory.
- The temporary files include the diagram source and the PNG. The usual cleanup runs after conversion unless `--debug` is enabled.
