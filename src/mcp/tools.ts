import { link, lstat, mkdtemp, realpath, rm, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { Catalog } from '../core/catalog.js';
import { defaultTemplateRef } from '../core/config.js';
import { MdpressError } from '../core/errors.js';
import { localizeWarning, renderFile } from '../core/render.js';
import { isWindowsDeviceName } from '../core/windows.js';

const listArgs = z.strictObject({});
const renderArgs = z.strictObject({
  file: z.string().min(1).max(4096).describe('Markdown file relative to the project root, e.g. reports/status.md'),
  template: z.string().min(1).max(100).describe('Template slug, pinned slug@revision or ID. Defaults to the configured template.').optional(),
  formats: z.array(z.enum(['pdf', 'docx'])).min(1).max(2).describe('Defaults to ["pdf"].').optional(),
  toc: z.boolean().describe('Override the table of contents setting.').optional(),
  cover: z.boolean().describe('Override the cover setting.').optional(),
  output: z.string().min(1).max(200)
    .describe('Optional new base name beside the input, without a directory or extension.').optional(),
});

export const tools = [
  {
    name: 'docamole_list_templates',
    description: 'List available Docamole templates, their current revisions and the default selection.',
    inputSchema: z.toJSONSchema(listArgs),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'docamole_render',
    description: 'Render a local Markdown file offline. Creates new PDF or DOCX files beside it. Returns relative paths and warnings. Never overwrites.',
    inputSchema: z.toJSONSchema(renderArgs),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
];

class ToolError extends Error {}

async function listTemplates(args: Record<string, unknown>) {
  listArgs.parse(args);
  const ref = await defaultTemplateRef();
  const entries = await Catalog.default().list();
  return {
    defaultTemplate: ref,
    templates: entries.map(({ template: t, builtin }) => ({
      id: t.id, slug: t.slug, name: t.name, revision: t.revision, description: t.description,
      language: t.language, builtin, isDefault: [t.id, t.slug].some((key) => key === ref || `${key}@${t.revision}` === ref),
    })),
  };
}

/** Apply the same rules even when a client and server run on different platforms.
 * The colon exclusion covers drive-relative names as well as NTFS data streams. */
function portableName(name: string): boolean {
  return !!name && !name.startsWith('.') && !/[<>:"/\\|?*\x00-\x1f]|[ .]$/.test(name) && !isWindowsDeviceName(name);
}

/** Split before joining. Never normalize away parent references or follow junctions. */
async function inputPath(root: string, file: string) {
  const parts = file.split(/[/\\]/);
  if (parts[0] === '.') parts.shift();
  if (!/\.(md|markdown)$/i.test(file) || !parts.every(portableName)) {
    throw new ToolError('Use a relative .md or .markdown path without hidden, reserved or parent components.');
  }
  let path = root;
  for (const [index, part] of parts.entries()) {
    path = join(path, part);
    const stat = await lstat(path);
    const source = index === parts.length - 1;
    if (stat.isSymbolicLink() || (source ? !stat.isFile() || stat.nlink > 1 : !stat.isDirectory())) {
      throw new ToolError('Use a regular Markdown file without hard links, symbolic links or directory junctions.');
    }
  }
  return path;
}

async function renderDocument(args: z.infer<typeof renderArgs>, signal: AbortSignal) {
  const root = await realpath(process.env.DOCAMOLE_MCP_ROOT ?? process.env.MDPRESS_MCP_ROOT ?? process.cwd());
  const file = await inputPath(root, args.file);
  const dir = dirname(file);
  const formats = [...new Set(args.formats ?? ['pdf' as const])];
  const stem = args.output ?? basename(file, extname(file));
  if (args.output && (!portableName(stem) || /\.(pdf|docx|md|markdown)$/i.test(stem))) {
    throw new ToolError('Use a portable base name without a path, reserved name or file extension for output.');
  }
  const targets = formats.map((format) => join(dir, stem + '.' + format));
  for (const path of targets) {
    const existing = await lstat(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
    if (existing) {
      throw new ToolError('Output already exists. Choose a new base name in output.');
    }
  }

  signal.throwIfAborted();
  // Render the complete set privately first. Hard links publish on the same filesystem
  // with exclusive creation, including if a file or dangling symlink appeared meanwhile.
  const stage = await mkdtemp(join(dir, '.docamole-'));
  const published: string[] = [];
  try {
    const result = await renderFile(file, {
      templateRef: args.template,
      formats,
      output: join(stage, 'document'),
      overrides: { toc: args.toc, cover: args.cover },
      offline: true,
    });
    await inputPath(root, args.file);
    for (const [index, target] of targets.entries()) {
      signal.throwIfAborted();
      await link(result.outputs[index], target);
      published.push(target);
    }
    return {
      outputs: published.map((path) => relative(root, path).split(sep).join('/')),
      warnings: result.warnings.map((w) => localizeWarning(w, 'en')),
    };
  } catch (error) {
    await Promise.allSettled(published.map((path) => unlink(path)));
    throw error;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export function toolError(text: string) {
  return { isError: true, content: [{ type: 'text', text }] };
}

export async function callTool(name: string, args: Record<string, unknown>, signal: AbortSignal) {
  try {
    const data = name === 'docamole_list_templates'
      ? await listTemplates(args)
      : await renderDocument(renderArgs.parse(args), signal);
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
  } catch (err) {
    if (err instanceof z.ZodError) return toolError(z.prettifyError(err));
    if (err instanceof ToolError) return toolError(err.message);
    if (err instanceof MdpressError) {
      // Tool stderr and YAML parse errors can contain private text and local paths.
      if (err.code === 'TEMPLATE_NOT_FOUND' || err.code === 'DEPENDENCY_MISSING') return toolError(err.message);
      return toolError(`Docamole could not render this document (${err.key}). Check the source locally with docamole render --offline.`);
    }
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return toolError('Output already exists. Choose another name.');
    if (code === 'ENOENT') return toolError('Project directory or source not found. Check the relative file path.');
    return toolError('Could not access the document. Check permissions and filesystem support for hard links.');
  }
}
