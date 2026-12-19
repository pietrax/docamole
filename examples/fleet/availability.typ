// One hundred vans in service or maintenance. Dates run from 9 to 15 June 2026.
#set page(width: 465pt, height: 143pt, margin: 0pt, fill: rgb("f2f7f8"))
#set text(font: "Arial", size: 10pt, fill: rgb("456173"))
#let days = ("Tue 09", "Wed 10", "Thu 11", "Fri 12", "Sat 13", "Sun 14", "Mon 15")
#let vans = (91, 92, 94, 93, 97, 96, 96)
#let x(i) = 34pt + i * 66pt
#let y(n) = 106pt - (n - 90) * 11pt
#let green = rgb("00816f")
#place(top + left, dx: 13pt, dy: 45pt, text(size: 9pt, "Target 94"))
#place(top + left, polygon(fill: rgb("ccede5"), stroke: none, (x(0), 115pt), ..vans.enumerate().map(((i, n)) => (x(i), y(n))), (x(6), 115pt)))
#place(top + left, dx: 14pt, dy: y(94), line(length: 437pt, stroke: (paint: rgb("9db2bc"), dash: "dashed", thickness: 0.9pt)))
#for (i, n) in vans.enumerate() {
  if i > 0 {
    place(top + left, line(start: (x(i - 1), y(vans.at(i - 1))), end: (x(i), y(n)), stroke: 2pt + green))
  }
}
#for (i, n) in vans.enumerate() {
  place(top + left, dx: x(i) - 3.5pt, dy: y(n) - 3.5pt, circle(radius: 3.5pt, fill: green, stroke: 1pt + white))
  place(top + left, dx: x(i) - 26pt, dy: y(n) - 18pt, block(width: 52pt, align(center, box(fill: rgb("f2f7f8"), inset: 1pt, text(size: 11pt, weight: "bold", fill: rgb("0d334b"), str(n))))))
  place(top + left, dx: x(i) - 26pt, dy: 124pt, block(width: 52pt, align(center, days.at(i))))
}
