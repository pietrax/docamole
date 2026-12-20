import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderDesktopFile, type DesktopRenderInput } from '../src/core/desktop-render.js';
import * as engine from '../src/core/render.js';
import { hasTools, makePng, tempDir, unzipText } from './helpers.js';

let root: string;
let input: DesktopRenderInput;

beforeEach(async () => {
  root = await tempDir('docamole desktop ');
  vi.stubEnv('DOCAMOLE_TEMPLATES_DIR', join(root, 'templates'));
  input = { file: join(root, 'Status.MD'), template: 'report', formats: ['pdf', 'docx'] };
  await writeFile(input.file, '# Fleet\n\nReady for dispatch.\n');
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('Desktop file export', () => {
  it('only accepts local Markdown files, explicit templates and supported formats', async () => {
    const folder = join(root, 'folder.md');
    await mkdir(folder);
    for (const invalid of [
      { file: 'relative.md' }, { file: join(root, 'data.txt') }, { file: folder },
      { formats: [] }, { formats: ['png'] }, { template: ' ' }, { offline: false },
      { outputDir: '../exports' }, { outputDir: input.file }, { outputDir: join(root, 'missing') },
    ]) {
      await expect(renderDesktopFile({ ...input, ...invalid } as DesktopRenderInput)).rejects.toThrow();
    }
    expect((await readdir(root)).sort()).toEqual(['Status.MD', 'folder.md']);
  });

  it.skipIf(process.platform === 'win32')('rejects symlinks to Markdown files', async () => {
    const file = join(root, 'link.md');
    await symlink(input.file, file);
    await expect(renderDesktopFile({ ...input, file })).rejects.toThrow(/regular Markdown/);
  });

  it('checks template pins through the existing catalog before exporting', async () => {
    await expect(renderDesktopFile({ ...input, template: 'missing' })).rejects.toThrow(/not found/);
    await expect(renderDesktopFile({ ...input, template: 'report@999' })).rejects.toThrow(/revision/);
    expect(await readdir(root)).toEqual(['Status.MD']);
  });

  it('rolls back the first output if the second staged file is lost', async () => {
    vi.spyOn(engine, 'renderFile').mockImplementationOnce(async (_, opts) => {
      const pdf = opts.output + '.pdf';
      await writeFile(pdf, 'completed PDF');
      return { outputs: [pdf, opts.output + '.docx'], warnings: [], workDirs: [] };
    });
    await expect(renderDesktopFile(input)).rejects.toThrow();
    expect(await readdir(root)).toEqual(['Status.MD']);
  });

  it('keeps simultaneous drops and existing files separate, using one suffix per pair', async () => {
    await writeFile(join(root, 'Status.docx'), 'existing review');
    await writeFile(join(root, 'Status (2).pdf'), 'existing delivery');
    let counter = 0;
    vi.spyOn(engine, 'renderFile').mockImplementation(async (_, opts) => {
      const content = String(++counter);
      const outputs = opts.formats.map((format) => opts.output + '.' + format);
      await Promise.all(outputs.map((path) => writeFile(path, content)));
      return { outputs, warnings: [], workDirs: [] };
    });
    const jobs = await Promise.all([renderDesktopFile(input), renderDesktopFile(input)]);
    expect(jobs.map((job) => basename(job.outputs[0])).sort()).toEqual(['Status (3).pdf', 'Status (4).pdf']);
    for (const { outputs } of jobs) {
      expect(outputs[1]).toBe(outputs[0].replace(/\.pdf$/, '.docx'));
      expect(await readFile(outputs[0], 'utf8')).toBe(await readFile(outputs[1], 'utf8'));
    }
    expect(await readFile(join(root, 'Status.docx'), 'utf8')).toBe('existing review');
    expect(await readFile(join(root, 'Status (2).pdf'), 'utf8')).toBe('existing delivery');
    expect(await readdir(root)).toHaveLength(7);
  });

  it.runIf(hasTools)('renders both formats with local imagery into a different folder', async () => {
    const file = join(root, 'Fleet update.markdown');
    const outputDir = join(root, 'exports');
    await mkdir(outputDir);
    await writeFile(join(root, 'chart.png'), makePng(60, 30));
    await writeFile(file, '# Riverside\n\n![Fleet chart](chart.png)\n');
    const result = await renderDesktopFile({ ...input, file, outputDir, formats: ['docx', 'pdf'], cover: false, toc: false });
    const word = join(outputDir, 'Fleet update.docx');
    const pdf = join(outputDir, 'Fleet update.pdf');
    expect(result.outputs).toEqual([word, pdf]);
    expect((await readFile(pdf)).subarray(0, 5).toString()).toBe('%PDF-');
    const xml = await unzipText(await readFile(word), 'word/document.xml');
    expect(xml).toContain('Riverside');
    expect(xml).toContain('<w:drawing>');
    expect((await readdir(outputDir)).sort()).toEqual(['Fleet update.docx', 'Fleet update.pdf']);
  });

  it.runIf(hasTools)('blocks remote images without leaving staged or partial output', async () => {
    await writeFile(input.file, '![remote](https://example.invalid/chart.png)');
    await expect(renderDesktopFile(input)).rejects.toThrow(/local PNG or JPEG/);
    expect(await readdir(root)).toEqual(['Status.MD']);
  });
});
