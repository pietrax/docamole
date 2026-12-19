import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { imageSizeFromFile } from 'image-size/fromFile';
import { MdpressError } from './errors.js';

const execute = promisify(execFile);

async function diagram(source: string, dir: string, index: number): Promise<string> {
  const input = `diagram-${index}.mmd`;
  const output = `diagram-${index}.png`;
  const path = join(dir, output);
  await writeFile(join(dir, input), source);
  try {
    // Neither the source nor any user-supplied arguments pass through a shell.
    await execute('mmdc', ['-i', input, '-o', output, '-c', 'config.json', '-s', '2'], {
      cwd: dir,
      timeout: 45_000,
      maxBuffer: 1024 * 1024,
    });
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === 'ENOENT') throw new MdpressError('errors.mermaidMissing', 'DEPENDENCY_MISSING');
    const details = (e.stderr?.trim() || e.message).slice(0, 1200);
    throw new MdpressError('errors.mermaidFailed', 'RENDER_FAILED', { index, details });
  }
  const size = await imageSizeFromFile(path).catch(() => undefined);
  if (size?.type !== 'png' || !size.width || !size.height) {
    throw new MdpressError('errors.mermaidFailed', 'RENDER_FAILED', { index, details: 'mmdc → PNG' });
  }
  // Limit portrait diagrams too. Pandoc maps a percentage to the document's text width.
  const width = Math.max(1, Math.round(95 * Math.min(1, size.width / size.height)));
  return `![](<${encodeURI(path).replaceAll('#', '%23').replaceAll('?', '%3F')}>){width=${width}%}`;
}

/**
 * Optional preprocessing for trusted input only. Skip other fences as a unit so
 * examples inside longer Markdown fences stay literal. Preserve surrounding
 * Markdown verbatim, including front matter, without a writer round trip.
 */
export async function prepareMermaid(markdown: string, workDir: string): Promise<string> {
  const lines = markdown.split('\n');
  let dir: string | undefined;
  let index = 0;
  let start = 0;
  if (/^\uFEFF?---[ \t]*\r?$/.test(lines[0])) {
    const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*\r?$/.test(line));
    if (end > 0) start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)\r?$/.exec(lines[i]);
    if (!open || (open[1][0] === '`' && open[2].includes('`'))) continue;
    const begin = i;
    while (++i < lines.length) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(lines[i]);
      if (close?.[1].startsWith(open[1])) break;
    }
    if (i === lines.length || !/^(?:mermaid|\{\.mermaid\})$/i.test(open[2].trim())) continue;
    if (!dir) {
      dir = await mkdtemp(join(resolve(workDir), 'mermaid-'));
      await writeFile(join(dir, 'config.json'), JSON.stringify({ securityLevel: 'strict', htmlLabels: false }));
    }
    const image = await diagram(lines.slice(begin + 1, i).join('\n'), dir, ++index);
    lines.splice(begin, i - begin + 1, image + (lines[i].endsWith('\r') ? '\r' : ''));
    i = begin;
  }
  return lines.join('\n');
}
