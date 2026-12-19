// Render the fleet example from actual page images. Distances in pt double as pixels at 72 ppi.
#set page(width: 1240pt, height: 740pt, margin: 0pt, fill: rgb("0d2433"))
#set text(font: "Arial", fill: white)
#let mint = rgb("68f1ce")
#let ink = rgb("0d2433")
#let pale = rgb("b0c9d4")
#let mono = "DejaVu Sans Mono"
#let at(x, y, body) = place(top + left, dx: x * 1pt, dy: y * 1pt, body)
#let label(x, y, value, size: 20pt, color: white, font: mono, weight: "regular") = at(x, y, text(fill: color, weight: weight, font: font, size: size, value))
#let command = "mdpress render fleet.md -t fleet -f pdf,docx"
#let source = read("fleet.md").split("\n")
#let sheet(file, x, y) = {
  at(x+7, y+8, rect(width: 445pt, height: 630pt, fill: rgb("174354").transparentize(85%)))
  at(x, y, image(file + ".png", width: 445pt, height: 630pt, fit: "stretch"))
}
#let frame(chars, file, progress: 0, old: none, done: true) = {
  // Source pane
  label(48, 36, "mdpress", weight: "bold", size: 53pt, font: "Arial")
  label(50, 105, "Markdown to PDF and Word", size: 28pt, font: "Arial", color: pale)
  at(50, 170, rect(width: 568pt, height: 370pt, fill: rgb("102f40"), radius: 11pt))
  label(76, 192, "fleet.md", size: 20pt, color: mint, weight: "bold")
  at(51, 228, line(length: 566pt, stroke: 1pt + rgb("315264")))
  if file == "pdf" {
    for (i, body) in source.slice(0, 10).enumerate() {
      let y = 247 + i * 29
      let fields = body.split(":")
      let key = if fields.len() > 1 { fields.first() + ":" } else { body }
      label(76, y, key, color: if key == "---" { pale } else { rgb("88d9ff") }, size: 19pt)
      if fields.len() > 1 {
        label(76 + key.len() * 11.44, y, body.slice(key.len()), color: rgb("fff1c4"), size: 19pt)
      }
    }
  } else {
    // The corresponding Markdown excerpt, wrapped to fit the editor.
    let excerpt(y, i, c) = at(76, y, block(width: 520pt, {
      set text(font: mono, size: 19pt, fill: c)
      set par(leading: 13pt)
      source.at(i)
    }))
    excerpt(249, 11, rgb("fff1c4"))
    excerpt(352, 13, rgb("88d9ff"))
    excerpt(391, 15, mint)
    excerpt(435, 17, white)
  }
  label(50, 586, "$", color: mint, size: 20pt, weight: "bold")
  label(76, 586, command.slice(0, chars), size: 20pt)
  if not done {
    at(77 + chars * 12.04, 584, rect(width: 10pt, height: 21pt, fill: mint))
  } else {
    for (i, kind) in ("pdf","docx").enumerate() {
      let x = 50 + i * 192
      let c = if kind == file { mint } else { pale }
      at(x,653, line(start: (0pt, 6pt), end: (6pt, 12pt), stroke: 3pt + c))
      at(x,653, line(start: (6pt, 12pt), end: (18pt, 0pt), stroke: 3pt + c))
      label(x+30, 651, "fleet." + kind, color: c, size: 20pt)
    }
  }
  // The actual PDF and the DOCX rendered in LibreOffice.
  at(670, 0, rect(width: 570pt, height: 740pt, fill: rgb("c7eae3")))
  label(732, 29, "fleet." + file, color: ink, size: 21pt, weight: "bold")
  label(1177 - (if file == "pdf" { 135 } else { 157 }), 30, if file == "pdf" { "PDF preview" } else { "Editable DOCX" }, color: rgb("315464"), size: 20pt)
  if old != none {
    sheet(old, 732, 70)
    // Wipe through the new page. This is a crop, never a morph of the two layouts.
    at(732, 70, block(width: 445pt, height: 631pt * progress, clip: true, place(top + left, image(file + ".png", width: 445pt, height: 630pt, fit: "stretch"))))
    at(731, 68 + 631*progress, rect(width: 447pt, height: 3pt, fill: rgb("18b495")))
  } else {
    sheet(file, 732, 70)
  }
}
#let length = command.len()
#frame(length, "pdf")
#for j in range(1, 7) {
  pagebreak()
  frame(length, "docx", old: "pdf", progress: j / 7)
}
#pagebreak()
#frame(length, "docx")
#for j in range(0, length, step: 2) {
  pagebreak()
  frame(j, "docx", done: false)
}
#pagebreak()
#frame(length, "docx", done: false)
#for j in range(1, 7) {
  pagebreak()
  frame(length, "pdf", old: "docx", progress: j / 7)
}
