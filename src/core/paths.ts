import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Package root: valid both for src/core (development) and dist/core (build). */
export const packageRoot = resolve(here, '..', '..');
export const builtinTemplatesDir = join(packageRoot, 'templates');
export const assetsDir = join(packageRoot, 'assets');
export const webDistDir = join(packageRoot, 'dist', 'web');

export function docamoleHome(): string {
  const override = process.env.DOCAMOLE_HOME || process.env.MDPRESS_HOME;
  if (override) return resolve(override);

  // Use one complete profile. Keep an existing mdpress catalog and settings in
  // place on upgrade, without merging profiles or writing on the first read.
  const root = join(homedir(), '.config');
  const current = join(root, 'docamole');
  const legacy = join(root, 'mdpress');
  return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

export { docamoleHome as mdpressHome };

export function userTemplatesDir(): string {
  const override = process.env.DOCAMOLE_TEMPLATES_DIR || process.env.MDPRESS_TEMPLATES_DIR;
  return override ? resolve(override) : join(docamoleHome(), 'templates');
}

export function configPath(): string {
  return join(docamoleHome(), 'config.json');
}
