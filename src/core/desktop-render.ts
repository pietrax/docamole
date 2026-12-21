import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdtemp, rm, unlink } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { isLanguage, LANGUAGES, t, type Language } from '../i18n/index.js';
import { MdpressError } from './errors.js';
import type { Format } from './options.js';
import { localizeWarning, renderFile, type Warning } from './render.js';
import { isWindowsDeviceName } from './windows.js';

const absolutePath = z.string().refine((path) => isAbsolute(path) && !path.includes('\0'));
const request = z.strictObject({
  file: absolutePath,
  outputDir: absolutePath.optional(),
  template: z.string().trim().min(1),
  formats: z.array(z.enum(['pdf', 'docx'])).min(1).max(2),
  lang: z.enum(LANGUAGES).optional(),
  toc: z.boolean().optional(),
  cover: z.boolean().optional(),
});

export type DesktopRenderInput = z.infer<typeof request>;

// Keep tool diagnostics, private paths and command-line instructions out of the file queue.
export function desktopMessage(error: unknown, lang: Language): string {
  const tr = (key: string) => t(key, {}, lang);
  if (error instanceof MdpressError) {
    if (error.code === 'DEPENDENCY_MISSING') return tr('desktop.conversion.unavailable');
    if (error.code === 'RENDER_FAILED') return tr('desktop.conversion.failed');
    if (error.code === 'TEMPLATE_NOT_FOUND') return tr('desktop.missing');
    if (error.key === 'errors.frontmatterInvalid') return tr('desktop.conversion.metadata');
    if (error.key === 'errors.fileNotFound') return tr('desktop.conversion.selectAgain');
    return error.localize(lang);
  }
  switch ((error as NodeJS.ErrnoException)?.code) {
    case 'ENOENT': return tr('desktop.conversion.selectAgain');
    case 'ENOSPC': return tr('desktop.conversion.space');
    case 'EACCES': case 'EPERM': case 'EROFS': return tr('desktop.conversion.access');
    default: return tr('desktop.conversion.failed');
  }
}

export function desktopWarnings(warnings: Warning[], lang: Language): string[] {
  return [...new Set(warnings.map((w) => w.key === 'warnings.tool'
    ? t('desktop.conversion.review', {}, lang)
    : localizeWarning(w, lang)))];
}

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
  const lang = isLanguage(input?.lang) ? input.lang : 'en';
  const parsed = request.safeParse(input);
  if (!parsed.success) throw new Error(t('desktop.conversion.options', {}, lang));
  const { file, template, outputDir, toc, cover } = parsed.data;
  const dir = outputDir ?? dirname(file);
  const ext = extname(file);
  const stem = basename(file, ext);
  const formats = [...new Set(parsed.data.formats)];
  if (!/^\.(md|markdown)$/i.test(ext) || (process.platform === 'win32' && (stem.includes(':') || isWindowsDeviceName(stem)))) {
    throw new Error(t('desktop.conversion.file', {}, lang));
  }
  try {
    if (!(await lstat(file)).isFile()) throw new MdpressError('desktop.conversion.file', 'BAD_INPUT');
    if (!(await lstat(dir)).isDirectory()) throw new MdpressError('desktop.conversion.folder', 'BAD_INPUT');
    const stage = await mkdtemp(join(dir, '.docamole-'));
    try {
      const result = await renderFile(file, {
        templateRef: template,
        formats,
        output: join(stage, 'document'),
        overrides: { toc, cover },
        offline: true,
        desktop: true,
      });
      const warnings = desktopWarnings(result.warnings, lang);
      const outputs = await publishSet(result.outputs, formats, dir, stem);
      return { outputs, warnings };
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  } catch (error) {
    throw new Error(desktopMessage(error, lang), { cause: error });
  }
}
