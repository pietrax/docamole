# Document variables

Use the same template for several customers. Keep the customer's name, project
code and review status in the Markdown source so that changing a single value
updates the body, running header and footer in both PDF and Word.

## Write the document

Save the following as `review.md`. This example works with any built-in template.

```markdown
---
title: Fleet acceptance report
variables:
  client: Northline Transit
  project: Riverside
  protocol: "00017/2026"
  classification: Internal
  revision: 3
---

# Delivery for {{client}}

The team has completed the **{{project}}** inspection.

| Reference | Revision | Distribution |
|---|---:|---|
| {{protocol}} | {{revision}} | {{classification}} |
```

Generate both formats from the same file.

```sh
docamole render review.md -t technical -f pdf,docx --offline
```

## Add a running header and footer

1. Run `docamole serve`, open **Templates** and duplicate **Technical**. Give the
   copy the slug `fleet-review`.
2. Edit the header's center text to read `{client} / {project}`. Leave the side
   slots empty to use the whole width.
3. Put `{classification} · Rev. {revision}` on the left of the footer and
   `{protocol} · {page}/{pages}` on the right. Save the template.
4. Open **Convert**, choose the saved template and load `review.md`, or run
   `docamole render review.md -t fleet-review -f pdf,docx --offline`.

The template editor uses a sample document. A custom field remains visible as
a placeholder until you preview a document that defines it.

## Rules

- Use double braces in the body and single braces in template headers and
  footers. Field names are case-sensitive. Start with an ASCII letter, then use
  letters, digits, underscores or hyphens.
- Values can be text, finite numbers or booleans. Quote codes such as `"0007"`
  to keep leading zeroes. A YAML literal block with `|-` preserves line breaks.
- Use `**{{client}}**` to apply bold. Values are inserted as plain text in a
  single pass. Markdown syntax and nested placeholders inside values stay
  literal. Inline code, code blocks, link destinations and document metadata
  are left alone.
- The built-in header and footer fields `{title}`, `{subtitle}`, `{author}`,
  `{date}`, `{page}` and `{pages}` take precedence. In the body, only names
  explicitly declared under `variables` expand.
- Unknown placeholders stay visible. Check the preview before distribution.
  The document's `variables.revision` is independent of the template revision.
