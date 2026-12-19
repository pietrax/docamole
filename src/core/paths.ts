import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Package root: valid both for src/core (development) and dist/core (build). */
export const packageRoot = resolve(here, '..', '..');
export const builtinTemplatesDir = join(packageRoot, 'templates');
export const assetsDir = join(packageRoot, 'assets');
export const webDistDir = join(packageRoot, 'dist', 'web');

export function mdpressHome(): string {
  const override = process.env.MDPRESS_HOME;
  return override ? resolve(override) : join(homedir(), '.config', 'mdpress');
}

export function userTemplatesDir(): string {
  const override = process.env.MDPRESS_TEMPLATES_DIR;
  return override ? resolve(override) : join(mdpressHome(), 'templates');
}

export function configPath(): string {
  return join(mdpressHome(), 'config.json');
}
