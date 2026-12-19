# Fleet dispatch example

Use Docamole to turn this fictional [Markdown report](fleet.md) into a shareable [PDF](fleet.pdf) and an editable [Word document](fleet.docx). Open a terminal in this directory.

```sh
docamole templates import fleet.zip
docamole render fleet.md -t fleet -f pdf,docx -o out/ --offline
```

Import the template once. The command writes both files under `out/`, keeping the samples intact.

Change `variables.client`, `variables.protocol` or `variables.classification` in [fleet.md](fleet.md) and render again. The first field appears in the header, the other two in the footer. The [template source](template/template.json) includes a local [vector mark](template/logo.svg). The chart is a local PNG.

The template uses Arial. A different font or word processor may change line breaks. To rebuild the chart, template ZIP, sample files and README animation from a built checkout, run `bash scripts/demo.sh` from the repository root with LibreOffice, Poppler, zip and ImageMagick 7 available. Set `SOFFICE` to the absolute path of the LibreOffice executable if it is outside your search path. To refresh only the animation using the existing PDF and DOCX, run `bash scripts/demo.sh --animation-only`.
