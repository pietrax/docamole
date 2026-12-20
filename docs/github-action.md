# Build PDF and Word files with GitHub Actions

Create `report.md` and save this workflow as `.github/workflows/documents.yml`. Push to `main`, open the **Documents** run and download the **report** artifact. It contains `document.pdf` and `document.docx`.

```yaml
name: Documents
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: pietrax/docamole@action-v1
        id: docs
        with:
          input: report.md
          template: report
          formats: pdf,docx
      - uses: actions/upload-artifact@v7
        with:
          name: report
          path: ${{ steps.docs.outputs.directory }}
          if-no-files-found: error
          retention-days: 7
```

For reproducible builds, pin each action to a reviewed commit SHA. Use a GitHub-hosted Ubuntu x64 runner. The action sets up Node.js 24, Pandoc 3.14 and Typst 0.15.1, then downloads the Docamole 2.0.0 release archive and verifies its SHA-256 digest. Install any fonts your template needs on the runner before this step.

## Inputs

| Input | Value |
| --- | --- |
| `input` | Required. Path to one `.md` or `.markdown` file in the checkout. |
| `formats` | `pdf`, `docx` or `pdf,docx` (default). |
| `template` | Built-in slug (`report`, `standard`, `technical`, `letter`) or a revision such as `report@1`. Defaults to the imported template when supplied, otherwise `report`. |
| `template-zip` | Optional path to a trusted [Docamole template ZIP](templates.md) in the checkout. If you also specify `template`, it must match the imported template. |

Use workspace-relative paths without symlinks, hard links or parent directory references. To reproduce the [fleet report](../examples/fleet/) from a checkout containing the example, use these inputs in place of the ones above.

```yaml
with:
  input: examples/fleet/fleet.md
  template-zip: examples/fleet/fleet.zip
```

## Outputs and privacy

Each invocation uses a fresh catalog and output directory under the runner's temporary folder. The `directory` output contains only the generated files. The `pdf` and `docx` outputs give their absolute paths and are empty for omitted formats. Use distinct artifact names when generating several reports.

Setup requires network access. [Offline rendering](offline.md) restricts document images to local PNG or JPEG files under the source folder. The runner still receives the checked-out files. The separate upload step shares the outputs with people who can access workflow artifacts. Omit it for documents that should stay on the runner.
