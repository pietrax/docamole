// Executed as an ES module from the root of the verified Docamole archive.
import { appendFile, lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { Catalog } from './dist/core/catalog.js';
import { parseFormats } from './dist/core/options.js';
import { localizeWarning, renderFile } from './dist/core/render.js';

const env = process.env;

async function workspaceFile(value, extension) {
  if (!value || isAbsolute(value) || /[\x00-\x1f\\]/.test(value) || !extension.test(value)) {
    throw new Error('Expected a relative workspace path with the correct extension.');
  }
  const parts = value.replace(/^\.\//, '').split('/');
  let file = await realpath(env.GITHUB_WORKSPACE);
  for (const [index, part] of parts.entries()) {
    if (!part || part === '.' || part === '..' || part === '.git') throw new Error('Invalid path component.');
    file = join(file, part);
    const info = await lstat(file);
    if (index < parts.length - 1 ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) {
      throw new Error('Use regular files without links.');
    }
  }
  return file;
}

function annotate(level, message) {
  const escaped = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  console.log(`::${level}::${escaped}`);
}

async function run() {
  const input = await workspaceFile(env.SOURCE, /\.(md|markdown)$/i);
  const formats = parseFormats(env.FORMATS);
  const catalog = Catalog.default();
  let templateRef = env.TEMPLATE || 'report';
  if (env.TEMPLATE_ZIP) {
    const archive = await workspaceFile(env.TEMPLATE_ZIP, /\.zip$/i);
    const imported = await catalog.importZip(await readFile(archive));
    templateRef = env.TEMPLATE || imported.template.slug;
    if ((await catalog.resolve(templateRef)).template.id !== imported.template.id) {
      throw new Error('The requested template does not match the ZIP. Check its slug or omit template.');
    }
  }
  const directory = await mkdtemp(join(env.RUNNER_TEMP, 'documents-'));
  try {
    const output = join(directory, 'document');
    const result = await renderFile(input, { catalog, templateRef, formats, output, offline: true });
    for (const warning of result.warnings) annotate('warning', localizeWarning(warning, 'en'));
    const lines = [`directory=${directory}`, ...formats.map(ext => `${ext}=${output}.${ext}`)];
    await appendFile(env.GITHUB_OUTPUT, lines.join('\n') + '\n');
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

run().catch(error => {
  annotate('error', error.message);
  process.exitCode = 1;
});
