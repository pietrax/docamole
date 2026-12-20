import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdtemp, rm, unlink } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { Format } from './options.js';
import { localizeWarning, renderFile } from './render.js';
import { isWindowsDeviceName } from './windows.js';

const absolutePath = z.string().refine((path) => isAbsolute(path) && !path.includes('\0'));
const request = z.strictObject({
  file: absolutePath,
  outputDir: absolutePath.optional(),
  template: z.string().trim().min(1),
  formats: z.array(z.enum(['pdf', 'docx'])).min(1).max(2),
  toc: z.boolean().optional(),
  cover: z.boolean().optional(),
});

export type DesktopRenderInput = z.infer<typeof request>;

async function publishFile(source: string, target: string): Promise<void> {
  try {
    // On APFS and NTFS this publishes a complete file in one exclusive operation.
    await link(source, target);
  } catch (error) {
    // Removable drives (e.g. exFAT) may not support hard links.
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'ENOSYS' && code !== 'EINVAL') throw error;
    await copyFile(source, target, constants.COPYFILE_EXCL);
  }
}

async function publishSet(staged: string[], formats: Format[], dir: string, stem: string): Promise<string[]> {
  // A concurrent drop can win either name. If so, release just the files
  // created by this attempt and retry the entire set with a shared suffix.
  for (let n = 1; ; n++) {
    const base = n === 1 ? stem : `${stem} (${n})`;
    const outputs: string[] = [];
    try {
      for (const [index, format] of formats.entries()) {
        const target = join(dir, `${base}.${format}`);
        await publishFile(staged[index], target);
        outputs.push(target);
      }
      return outputs;
    } catch (error) {
      await Promise.all(outputs.map((path) => unlink(path)));
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/** Accept native paths from the desktop main process only. Keep the source
 * in place for relative assets and stage both formats before publishing. */
export async function renderDesktopFile(input: DesktopRenderInput): Promise<{ outputs: string[]; warnings: string[] }> {
  const parsed = request.safeParse(input);
  if (!parsed.success) throw new Error('Choose a local Markdown file, a template and at least one output format.');
  const { file, template, outputDir, toc, cover } = parsed.data;
  const dir = outputDir ?? dirname(file);
  const ext = extname(file);
  const stem = basename(file, ext);
  const formats = [...new Set(parsed.data.formats)];
  if (!/^\.(md|markdown)$/i.test(ext) || (process.platform === 'win32' && (stem.includes(':') || isWindowsDeviceName(stem)))) {
    throw new Error('Choose a .md or .markdown file.');
  }
  try {
    if (!(await lstat(file)).isFile()) throw new Error('Choose a regular Markdown file instead of a folder or shortcut.');
    if (!(await lstat(dir)).isDirectory()) throw new Error('Choose a folder for the generated documents.');
    const stage = await mkdtemp(join(dir, '.docamole-'));
    try {
      const result = await renderFile(file, {
        templateRef: template,
        formats,
        output: join(stage, 'document'),
        overrides: { toc, cover },
        offline: true,
      });
      const warnings = result.warnings.map((w) => localizeWarning(w, 'en'));
      const outputs = await publishSet(result.outputs, formats, dir, stem);
      return { outputs, warnings };
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  } catch (error) {
    switch ((error as NodeJS.ErrnoException).code) {
      case 'ENOENT': throw new Error('The source file or output folder is missing. Choose it again.');
      case 'ENOSPC': throw new Error('There is not enough free space to save the documents.');
      case 'EACCES': case 'EPERM': case 'EROFS':
        throw new Error('Check that the source is readable and the output folder is writable.');
      default: throw error;
    }
  }
}
