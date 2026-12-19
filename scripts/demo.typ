// The fleet pages are real PDF and DOCX exports. Distances in pt double as pixels at 72 ppi.
#let forest = rgb("153d2a")
#let ink = rgb("0d2b1d")
#let lime = rgb("c1ed65")
#let cream = rgb("fffaeb")
#let mint = rgb("a0e3c2")
#let gold = rgb("ffcb84")
#let pale = rgb("a9cdb2")
#let mono = "DejaVu Sans Mono"
#let round-face = ("Arial Rounded MT", "Arial")
#set page(width: 1240pt, height: 740pt, margin: 0pt, fill: forest)
#set text(font: "Arial", fill: cream)
#let at(x, y, body) = place(top + left, dx: x * 1pt, dy: y * 1pt, body)
#let label(x, y, value, size: 20pt, color: cream, font: mono, weight: "regular") = at(x, y,
  text(fill: color, weight: weight, font: font, size: size, value))
#let command = "docamole render fleet.md -t fleet -f pdf,docx"
#let source = read("fleet.md").split("\n")
#let sheet(file, x, y) = {
  at(x+7, y+8, rect(width: 445pt, height: 630pt, fill: forest.transparentize(85%)))
  at(x, y, image(file + ".png", width: 445pt, height: 630pt, fit: "stretch"))
}
#let frame(chars, file, progress: 0, old: none, done: true) = {
  // Source pane
  at(39, 18, image("docamole.png", width: 130pt))
  label(184, 34, "docamole", weight: "bold", size: 58pt, font: round-face, color: lime)
  label(187, 104, "Markdown to PDF and Word", size: 28pt, font: "Arial", color: cream)
  at(48, 169, rect(width: 574pt, height: 382pt, fill: ink, radius: 16pt))
  label(74, 191, "fleet.md", size: 20pt, color: lime, weight: "bold")
  at(49, 227, line(length: 572pt, stroke: 1pt + rgb("365337")))
  if file == "pdf" {
    for (i, body) in source.slice(0, 10).enumerate() {
      let y = 248 + i * 29
      let fields = body.split(":")
      let key = if fields.len() > 1 { fields.first() + ":" } else { body }
      label(74, y, key, color: if key == "---" { pale } else { mint }, size: 19pt)
      if fields.len() > 1 {
        label(74 + key.len() * 11.44, y, body.slice(key.len()), color: gold, size: 19pt)
      }
    }
  } else {
    // The corresponding Markdown excerpt, wrapped to fit the editor.
    let excerpt(y, i, c) = at(74, y, block(width: 522pt, {
      set text(font: mono, size: 19pt, fill: c)
      set par(leading: 13pt)
      source.at(i)
    }))
    excerpt(249, 11, gold)
    excerpt(352, 13, mint)
    excerpt(391, 15, lime)
    excerpt(435, 17, cream)
  }
  label(49, 593, "$", color: lime, size: 20pt, weight: "bold")
  label(75, 593, command.slice(0, chars), size: 20pt)
  if not done {
    at(76 + chars * 12.04, 590, rect(width: 10pt, height: 21pt, fill: lime))
  } else {
    for (i, kind) in ("pdf","docx").enumerate() {
      let x = 49 + i * 192
      let c = if kind == file { lime } else { pale }
      at(x,655, line(start: (0pt, 6pt), end: (6pt, 12pt), stroke: 3pt + c))
      at(x,655, line(start: (6pt, 12pt), end: (18pt, 0pt), stroke: 3pt + c))
      label(x+30, 653, "fleet." + kind, color: c, size: 20pt)
    }
  }
  // The actual PDF and the DOCX rendered in LibreOffice.
  at(670, 0, rect(width: 570pt, height: 740pt, fill: rgb("e7f2ce")))
  label(732, 29, "fleet." + file, color: ink, size: 21pt, weight: "bold")
  label(1177 - (if file == "pdf" { 135 } else { 157 }), 30, if file == "pdf" { "PDF preview" } else { "Editable DOCX" }, color: forest, size: 20pt)
  if old != none {
    sheet(old, 732, 70)
    // Wipe through the new page. This is a crop, never a morph of the two layouts.
    at(732, 70, block(width: 445pt, height: 631pt * progress, clip: true, place(top + left, image(file + ".png", width: 445pt, height: 630pt, fit: "stretch"))))
    at(731, 68 + 631*progress, rect(width: 447pt, height: 3pt, fill: rgb("89c556")))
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
