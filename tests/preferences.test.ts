import { describe, expect, it } from 'vitest';
import { matchesRef, override } from '../web/src/preferences.js';
import { resolveOptions } from '../src/core/options.js';
import { parseTemplate } from '../src/core/theme.js';

const template = parseTemplate({ slug: 'review', id: 'template', name: 'Report', revision: 3 });

describe('shared rendering preferences', () => {
  it('resolves both CLI and web defaults and refuses stale pins', () => {
    for (const ref of ['template', 'review', 'template@3', 'review@3']) expect(matchesRef(template, ref)).toBe(true);
    for (const ref of ['standard', 'template@2', 'review@2']) expect(matchesRef(template, ref)).toBe(false);
  });

  it('keeps front matter effective until explicitly overridden', () => {
    const meta = { toc: true, cover: false };
    const auto = JSON.parse(JSON.stringify({ toc: override('auto'), cover: override('auto') }));
    expect(auto).toEqual({});
    expect(resolveOptions(template, meta, auto)).toEqual(meta);
    expect(resolveOptions(template, meta, { toc: override('off'), cover: override('on') })).toEqual({ toc: false, cover: true });
  });
});
