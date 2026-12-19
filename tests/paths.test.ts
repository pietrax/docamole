import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { configPath, docamoleHome, mdpressHome, packageRoot, userTemplatesDir } from '../src/core/paths.js';
import { readConfig, writeConfig } from '../src/core/config.js';
import { MdpressError, exitCodeFor } from '../src/core/errors.js';

vi.mock('node:os', async (original) => ({ ...await original<typeof import('node:os')>(), homedir: vi.fn() }));

describe('paths', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'docamole home '));
    vi.mocked(homedir).mockReturnValue(home);
    vi.stubEnv('DOCAMOLE_HOME', undefined);
    vi.stubEnv('DOCAMOLE_TEMPLATES_DIR', undefined);
    vi.stubEnv('MDPRESS_HOME', undefined);
    vi.stubEnv('MDPRESS_TEMPLATES_DIR', undefined);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });

  it('packageRoot is the package root', () => {
    expect(existsSync(join(packageRoot, 'package.json'))).toBe(true);
  });
  it('uses ~/.config/docamole for a fresh install and creates nothing on read', () => {
    expect(docamoleHome()).toBe(join(home, '.config', 'docamole'));
    expect(mdpressHome()).toBe(docamoleHome());
    expect(existsSync(join(home, '.config'))).toBe(false);
  });
  it('keeps an existing mdpress profile together in place', async () => {
    const old = join(home, '.config', 'mdpress');
    await mkdir(join(old, 'templates'), { recursive: true });
    await writeFile(join(old, 'config.json'), '{"defaultTemplate":"team@2"}');
    expect(userTemplatesDir()).toBe(join(old, 'templates'));
    expect(await readConfig()).toEqual({ defaultTemplate: 'team@2' });
    await writeConfig({ language: 'en', defaultTemplate: 'team@2' });
    expect(existsSync(join(home, '.config', 'docamole'))).toBe(false);
    await mkdir(join(home, '.config', 'docamole'));
    expect(docamoleHome()).toBe(join(home, '.config', 'docamole'));
    expect(await readConfig()).toEqual({});
    vi.stubEnv('DOCAMOLE_HOME', old);
    expect(await readConfig()).toEqual({ language: 'en', defaultTemplate: 'team@2' });
  });
  it('prefers Docamole overrides and accepts legacy ones when unset or empty', () => {
    vi.stubEnv('MDPRESS_HOME', 'old');
    vi.stubEnv('MDPRESS_TEMPLATES_DIR', 'old team');
    vi.stubEnv('DOCAMOLE_HOME', 'new');
    vi.stubEnv('DOCAMOLE_TEMPLATES_DIR', 'new team');
    expect(configPath()).toBe(resolve('new', 'config.json'));
    expect(userTemplatesDir()).toBe(resolve('new team'));
    vi.stubEnv('DOCAMOLE_HOME', '');
    vi.stubEnv('DOCAMOLE_TEMPLATES_DIR', '');
    expect(configPath()).toBe(resolve('old', 'config.json'));
    expect(userTemplatesDir()).toBe(resolve('old team'));
  });
  it('MDPRESS_HOME overrides the root', () => {
    const root = join(tmpdir(), 'mdpress home');
    vi.stubEnv('MDPRESS_HOME', root);
    expect(userTemplatesDir()).toBe(join(root, 'templates'));
    expect(configPath()).toBe(join(root, 'config.json'));
  });
  it('resolves relative overrides and falls back on empty values', () => {
    vi.stubEnv('MDPRESS_HOME', 'workspace/config');
    vi.stubEnv('MDPRESS_TEMPLATES_DIR', 'workspace/team');
    expect(userTemplatesDir()).toBe(resolve('workspace', 'team'));
    expect(configPath()).toBe(resolve('workspace', 'config', 'config.json'));
    vi.stubEnv('MDPRESS_HOME', '');
    vi.stubEnv('MDPRESS_TEMPLATES_DIR', '');
    expect(userTemplatesDir()).toBe(join(home, '.config', 'docamole', 'templates'));
  });
});

describe('errors', () => {
  it('exitCodeFor: 2 for missing dependencies, 1 otherwise', () => {
    expect(exitCodeFor(new MdpressError('errors.dependenciesMissing', 'DEPENDENCY_MISSING', { list: 'x' }))).toBe(2);
    expect(exitCodeFor(new MdpressError('errors.formatMissing', 'BAD_INPUT'))).toBe(1);
    expect(exitCodeFor(new Error('x'))).toBe(1);
  });
});
