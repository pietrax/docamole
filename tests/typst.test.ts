import { describe, expect, it } from 'vitest';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildTypstTemplate, resolveTypstFont, textContent, typstString, type TypstContext } from '../src/core/typst.js';
import { parseTemplate } from '../src/core/theme.js';
import { run } from '../src/core/exec.js';
import { assetsDir } from '../src/core/paths.js';
import { hasTools, makePng, tempDir } from './helpers.js';

const tpl = (over: Record<string, unknown> = {}) => parseTemplate({ id: 'abcd1234', slug: 'p', name: 'P', ...over });
const ctx = (over: Partial<TypstContext> = {}): TypstContext => ({
  template: tpl(),
  logoPath: null,
  cover: false,
  toc: false,
  fallbackTitle: 'document',
  ...over,
});

describe('typstString', () => {
  it('escapes quotes, backslashes, newlines and doubles $', () => {
    expect(typstString('a"b\\c$d\ne')).toBe('"a\\"b\\\\c$$d\\ne"');
  });
});

describe('textContent', () => {
  it('translates placeholders into Typst expressions', () => {
    expect(textContent('{title} — p. {page}/{pages}')).toBe(
      '[#meta-title#" — p. "#counter(page).display()#"/"#str(counter(page).final().first())]',
    );
  });
});

describe('buildTypstTemplate', () => {
  it('applies optional justification after the cover and outline, excluding tables and headings', () => {
    const out = buildTypstTemplate(ctx({ cover: true, toc: true, template: tpl({ blocks: { justify: true } }) }));
    expect(out.indexOf('#set par(justify: true)')).toBeGreaterThan(out.indexOf('#outline('));
    expect(out.indexOf('$body$')).toBeGreaterThan(out.indexOf('#set par(justify: true)'));
    for (const selector of ['heading', 'table.cell', 'raw.where(block: true)', 'figure.caption']) {
      expect(out).toContain(`#show ${selector}: set par(justify: false)`);
    }
    expect(buildTypstTemplate(ctx())).not.toContain('justify: true');
  });

  it('lets tables break across pages and left-aligns cells without explicit alignment', () => {
    const out = buildTypstTemplate(ctx());
    expect(out).toContain('#show figure.where(kind: table): set block(breakable: true)');
    expect(out).toContain('#show table.cell.where(align: auto): set align(start)');
  });

  it('standard: portrait A4, footer with page number, no header or cover', () => {
    const out = buildTypstTemplate(ctx());
    expect(out).toContain('paper: "a4"');
    expect(out).toContain('flipped: false');
    expect(out).toContain('header: none,');
    expect(out).toContain('counter(page).display()');
    expect(out).toContain('$body$');
    expect(out).toContain('$if(title)$');
    expect(out).not.toContain('#page(header: none, footer: none)');
    expect(out).not.toContain('#outline');
  });

  it('landscape Letter', () => {
    const out = buildTypstTemplate(ctx({ template: tpl({ page: { size: 'Letter', orientation: 'landscape' } }) }));
    expect(out).toContain('paper: "us-letter"');
    expect(out).toContain('flipped: true');
  });

  it('numbered headings down to level 3', () => {
    expect(buildTypstTemplate(ctx({ template: tpl({ headings: { numbered: true } }) }))).toContain(
      'numbering("1.1.1."',
    );
  });

  it('cover with a double-height logo', () => {
    const out = buildTypstTemplate(ctx({ cover: true, logoPath: '/tmp/logo.png' }));
    expect(out).toContain('#page(header: none, footer: none)[');
    expect(out).toContain('image("/tmp/logo.png", height: 24mm)');
  });

  it('cover: only the chosen fields', () => {
    const out = buildTypstTemplate(ctx({ cover: true, template: tpl({ cover: { fields: ['title', 'date'] } }) }));
    expect(out).toContain('meta-date');
    expect(out).not.toContain('meta-subtitle))');
  });

  it('a logo slot without a file counts as empty', () => {
    const out = buildTypstTemplate(ctx({ template: tpl({ header: { left: { type: 'logo' } } }) }));
    expect(out).toContain('header: none,');
  });

  it('skipFirstPage hides the band on the first physical page', () => {
    const t = tpl({ header: { right: { type: 'text', value: '{title}' }, skipFirstPage: true } });
    expect(buildTypstTemplate(ctx({ template: t }))).toContain('here().page() > 1');
  });

  it('table of contents and striped rows', () => {
    const out = buildTypstTemplate(ctx({ toc: true, template: tpl({ blocks: { tableStriped: true } }) }));
    expect(out).toContain('#outline(depth: 3)');
    expect(out).toContain('calc.even(y)');
  });

  it('the fallback title is escaped', () => {
    const out = buildTypstTemplate(ctx({ fallbackTitle: 'report "$"' }));
    expect(out).toContain(`$else$#${typstString('report "$"')}$endif$`);
  });

  it('sets the document language from the template', () => {
    expect(buildTypstTemplate(ctx())).toContain('lang: "en"');
    expect(buildTypstTemplate(ctx({ template: tpl({ language: 'it' }) }))).toContain('lang: "it"');
  });
});

describe.runIf(hasTools)('real compilation with pandoc and typst', () => {
  it('wraps long identifiers inside narrow PDF cells without splitting short numbers', async () => {
    const dir = await tempDir();
    try {
      await writeFile(join(dir, 'template.typ'), buildTypstTemplate(ctx()));
      const markdown = [
        '| Date | Model | Sample | Score | Area | Roof | Road | Pool |',
        '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |',
        '| 2026-11-05 | model_v6 | test_northern_valley_county | 0.6444 | 0.8888 | | 0.6400 | |',
        '| 2026-11-06 | v5 | `a_really_long_code_identifier` | 0.6555 | | | | |',
      ].join('\n');
      await run('pandoc', ['-f', 'markdown', '-t', 'typst', '--template', 'template.typ', '-o', 'doc.typ'], {
        cwd: dir, input: markdown,
      });
      // Measure the actual typeset rows. Checking for a valid PDF alone misses overlapping text.
      await appendFile(join(dir, 'doc.typ'), [
        '', '#context {',
        '  let height(sample) = measure(width: 480pt, table(columns: (12.5%,) * 8,',
        '    [Date], [Model], sample, [0.6444], [], [], [], [])).height',
        // Compare with two actual lines in the same font. Doubling a row also
        // counts its fixed padding twice and fails with compact fallback fonts.
        '  let one = height([short])',
        '  let two = height([short#linebreak()row])',
        '  let two-code = height([`a`#linebreak()`b`])',
        '  assert(height([0.1234]) == one)',
        '  assert(height([test\\_many\\_counties\\_long\\_name\\_here\\_and\\_there]) >= two)',
        '  assert(height([`identifierthatistoolongandshouldbewrapped`]) >= two-code)',
        '  assert(height([#link("https://example.org")[longidentifierwithoutseparators]]) >= two)',
        '}',
      ].join('\n'));
      await run('typst', ['compile', '--root', '.', 'doc.typ', 'doc.pdf'], { cwd: dir });
      await run('typst', ['compile', '--ignore-system-fonts', '--root', '.', 'doc.typ', 'fallback.pdf'], { cwd: dir });
      expect((await readFile(join(dir, 'doc.pdf'))).subarray(0, 5).toString()).toBe('%PDF-');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  const md = [
    '---',
    'title: "Title $ \\"odd\\""',
    'author: [A, B]',
    '---',
    '',
    '# One',
    '',
    'Text *emphasis* and `code`.',
    '',
    '> quote',
    '',
    '| a | b |',
    '|---|---|',
    '| 1 | 2 |',
    '| 3 | 4 |',
    '',
    '    let x = 1;',
    '',
    '## Two',
    '',
    '---',
    '',
    'End.',
    '',
  ].join('\n');

  const cases: [string, Record<string, unknown>, Partial<TypstContext>][] = [
    ['standard', {}, {}],
    [
      'cover, table of contents, numbering, logo and special text in the header',
      {
        headings: { numbered: true },
        header: {
          left: { type: 'logo' },
          right: { type: 'text', value: 'Price $5 "quoted" #hash \\ <b> & co {title}' },
          rule: true,
          skipFirstPage: true,
        },
        footer: { rule: true },
        blocks: { tableStriped: true, quoteBar: false, justify: true },
      },
      { cover: true, toc: true },
    ],
    ['landscape Letter', { page: { size: 'Letter', orientation: 'landscape' } }, {}],
  ];

  it.each(cases)('%s', async (_name, over, flags) => {
    const dir = await tempDir();
    const logo = join(dir, 'logo.png');
    await writeFile(logo, makePng(60, 20));
    await writeFile(join(dir, 'in.md'), md);
    const template = buildTypstTemplate(ctx({ template: tpl(over), logoPath: 'logo.png', fallbackTitle: 'in', ...flags }));
    await writeFile(join(dir, 'template.typ'), template);
    await run('pandoc', ['in.md', '-f', 'markdown', '-t', 'typst', '--template', 'template.typ', '-o', 'doc.typ'], {
      cwd: dir,
    });
    await run('typst', ['compile', '--root', '.', 'doc.typ', 'doc.pdf'], { cwd: dir });
    expect((await readFile(join(dir, 'doc.pdf'))).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('images.lua: local paths, missing images and unreachable remote images', async () => {
    const dir = join(await tempDir(), 'caf\u00e9 folder');
    await mkdir(join(dir, 'img'), { recursive: true });
    await writeFile(join(dir, 'img', 'p.png'), makePng(4, 4));
    await writeFile(join(dir, 'img', 'space one.png'), makePng(4, 4));
    const input = '![space](<img/space one.png>)\n\n![one](img/p.png)\n\n![missing](nope.png)\n\n![remote](http://127.0.0.1:9/x.png)\n';
    const stage = process.platform === 'win32';
    const r = await run('pandoc', ['-f', 'markdown', '-t', 'typst', '--lua-filter', join(assetsDir, 'filters', 'images.lua')], {
      input,
      cwd: dir,
      env: { MDPRESS_BASE: dir, MDPRESS_STAGE: stage ? '1' : '' },
    });
    const out = r.stdout.toString('utf8');
    expect(out).toContain(stage ? 'media-1.png' : join(dir, 'img', 'space one.png'));
    expect(out).toContain(stage ? 'media-2.png' : join(dir, 'img', 'p.png'));
    expect(out).toContain('missing');
    expect(out).not.toContain('nope.png');
    expect(out).not.toContain('127.0.0.1');
    expect(r.stderr).toContain('mdpress:image-not-found:nope.png');
    expect(r.stderr).toContain('mdpress:image-unreachable:http://127.0.0.1:9/x.png');
  });
});

describe('header and footer layout', () => {
  it('uses the full width when only the center slot is filled', () => {
    const out = buildTypstTemplate(ctx({ template: tpl({ footer: { right: { type: 'empty' }, center: { type: 'text', value: 'contacts' } } }) }));
    expect(out).toContain('grid(columns: (1fr,), align: (center + horizon,), [#"contacts"])');
  });

  it('keeps three columns when a side slot is filled', () => {
    expect(buildTypstTemplate(ctx())).toContain('grid(columns: (1fr, 1fr, 1fr)');
  });

  it('applies the band text size and bold', () => {
    const out = buildTypstTemplate(ctx({ template: tpl({ footer: { textSize: 6.5, bold: true } }) }));
    expect(out).toContain('set text(size: 6.5pt, weight: "bold", fill: c-muted)');
  });

  it('defaults the band text size to the small scale of the body size', () => {
    expect(buildTypstTemplate(ctx())).toContain('set text(size: 9.02pt, weight: "regular", fill: c-muted)');
  });

  it('scales the logo down to fit its column', () => {
    const out = buildTypstTemplate(ctx({ logoPath: '/tmp/logo.png', template: tpl({ header: { center: { type: 'logo' } } }) }));
    expect(out).toContain('layout(size => {');
    expect(out).toContain('measure(img).width > size.width');
  });
});

describe('resolveTypstFont', () => {
  it('prefers the requested defaults when available, preserving their installed names', () => {
    const fonts = ['Arial', 'Consolas', 'Times New Roman', 'Georgia', 'Helvetica Neue', 'Menlo'];
    expect(resolveTypstFont('helvetica neue', fonts)).toBe('Helvetica Neue');
    expect(resolveTypstFont('Menlo', fonts)).toBe('Menlo');
    expect(resolveTypstFont('Georgia', fonts)).toBe('Georgia');
  });
  it.each([
    ['Arial', 'Consolas', 'Times New Roman'],
    ['Liberation Sans', 'Liberation Mono', 'Liberation Serif'],
    ['DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif'],
    ['Libertinus Serif', 'DejaVu Sans Mono', 'Libertinus Serif'],
  ])('uses the available families for body (%s), code (%s) and headings (%s)', (body, mono, heading) => {
    const fonts = ['Libertinus Serif', heading, mono, body];
    const out = buildTypstTemplate(ctx({ template: tpl({ fonts: { heading: 'Georgia' } }), fonts }));
    expect(out).toContain(`#set text(font: ("${body}",)`);
    expect(out).toContain(`#show raw: set text(font: ("${mono}",)`);
    expect(out).toContain(`#show heading: set text(font: ("${heading}",)`);
  });
  it('keeps missing custom families and never selects an unavailable fallback', () => {
    expect(resolveTypstFont('Brand Sans', ['Arial', 'Liberation Sans'])).toBe('Brand Sans');
    expect(resolveTypstFont('Menlo', ['Arial'])).toBe('Menlo');
    expect(resolveTypstFont('Georgia', [])).toBe('Georgia');
  });
  it('keeps names Typst knows', () => {
    expect(resolveTypstFont('Arial', ['Arial', 'DM Sans 9pt'])).toBe('Arial');
  });
  it('maps a variable font family to the name Typst lists', () => {
    expect(resolveTypstFont('DM Sans', ['Arial', 'DM Sans 9pt'])).toBe('DM Sans 9pt');
  });
  it('matches case-insensitively and leaves unknown fonts unchanged', () => {
    expect(resolveTypstFont('dm sans', ['DM Sans 9pt'])).toBe('DM Sans 9pt');
    expect(resolveTypstFont('Missing Font', ['DM Sans 9pt'])).toBe('Missing Font');
  });
  it('is used for the body font when the font list is known', () => {
    const out = buildTypstTemplate(ctx({ template: tpl({ fonts: { body: 'DM Sans' } }), fonts: ['DM Sans 9pt'] }));
    expect(out).toContain('#set text(font: ("DM Sans 9pt",)');
  });
});
