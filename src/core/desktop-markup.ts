// Work on Pandoc's parsed lists, never on the Markdown source. Literal examples
// in code, including HTML tags and backslashes, must survive unchanged.
const inlineStyles = new Map([
  ['b', 'Strong'], ['strong', 'Strong'], ['i', 'Emph'], ['em', 'Emph'],
  ['u', 'Underline'], ['s', 'Strikeout'], ['del', 'Strikeout'], ['strike', 'Strikeout'],
  ['sup', 'Superscript'], ['sub', 'Subscript'],
]);

type Raw = { t: 'RawBlock' | 'RawInline'; c: [string, string] };

function isRaw(node: unknown): node is Raw {
  const type = (node as Raw | null)?.t;
  return type === 'RawBlock' || type === 'RawInline';
}

function pageBreak(format: string, text: string): boolean {
  switch (format) {
    case 'html': return /^<!--\s*page[- ]?break\s*-->$/i.test(text);
    case 'tex': case 'latex': return /^\\(?:newpage|clearpage|pagebreak(?:\[4\])?)$/.test(text);
    case 'typst': return /^#pagebreak\(\s*\);?$/.test(text);
    default: return false;
  }
}

/** Replace raw nodes with structured content. Return true for a lossy fallback.
 * The offline validator still inspects the entire tree after this step. */
export function normalizeDesktopMarkup(doc: unknown): boolean {
  let fallback = false;

  function visit(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    if (!Array.isArray(value)) {
      for (const child of Object.values(value)) visit(child);
      return;
    }

    for (const item of value) visit(item);
    if (!value.some(isRaw)) return;
    const out: unknown[] = [];
    const open: { tag: string; start: number }[] = [];
    for (const item of value) {
      if (!isRaw(item)) {
        out.push(item);
        continue;
      }

      const block = item.t === 'RawBlock';
      const [format, source] = item.c;
      const text = source.trim();
      if (block && pageBreak(format, text)) {
        out.push({ t: 'Div', c: [['', ['pagebreak'], []], []] });
        continue;
      }
      if (format === 'html') {
        if (text.startsWith('<!--') && text.indexOf('-->') === text.length - 3) continue;
        if (!block && /^<br\s*\/?>$/i.test(text)) {
          out.push({ t: 'LineBreak' });
          continue;
        }
        if (block && /^<hr\s*\/?>$/i.test(text)) {
          out.push({ t: 'HorizontalRule' });
          continue;
        }
        // Pandoc already parsed the text inside these structural wrappers.
        if (block && /^<\/?(?:p|section|article|details|summary|header|footer)>$/i.test(text)) continue;
        const pair = !block && /^<(\/?)([a-z]+)>$/i.exec(text);
        if (pair) {
          const tag = pair[2].toLowerCase();
          const style = inlineStyles.get(tag);
          if (style && !pair[1] && open.length < 32) {
            open.push({ tag, start: out.length });
            continue;
          }
          if (style && pair[1] && open.at(-1)?.tag === tag) {
            const start = open.pop()!.start;
            out.push({ t: style, c: out.splice(start) });
            continue;
          }
        }
      }

      // Never pass arbitrary HTML, XML, TeX or Typst instructions to a writer.
      // Keep unsupported content as inert, escaped text with one review notice.
      fallback = true;
      out.push({ t: block ? 'CodeBlock' : 'Code', c: [['', [], []], source] });
    }
    if (open.length) fallback = true;
    value.length = 0;
    for (const item of out) value.push(item);
  }

  visit(doc);
  return fallback;
}
