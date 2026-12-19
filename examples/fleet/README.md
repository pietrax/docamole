# Fleet dispatch example

This fictional operations report uses the same model for a shareable [PDF](fleet.pdf) and an editable [Word document](fleet.docx). Open a terminal in this directory.

```sh
mdpress templates import fleet.zip
mdpress render fleet.md -t fleet -f pdf,docx
```

Import the template once. The command above replaces the two sample outputs. Use `-o out/` to keep them intact.

Change `variables.client`, `variables.protocol` or `variables.classification` in [fleet.md](fleet.md) and render again. The first field appears in the header, the other two in the footer. The [template source](template/template.json) includes a local [vector mark](template/logo.svg). The chart is a local PNG, so both files can also be generated with `--offline`.

The template uses Arial. A different font or word processor may change line breaks. To rebuild the chart, template ZIP, sample files and README animation from a built checkout, run `bash scripts/demo.sh` from the repository root with LibreOffice, Poppler, zip and ImageMagick 7 available. Set `SOFFICE` to the absolute path of the LibreOffice executable if it is outside your search path.
