import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { configPath, mdpressHome, packageRoot, userTemplatesDir } from '../src/core/paths.js';
import { MdpressError, exitCodeFor } from '../src/core/errors.js';

describe('paths', () => {
  beforeEach(() => {
    vi.stubEnv('MDPRESS_HOME', undefined);
    vi.stubEnv('MDPRESS_TEMPLATES_DIR', undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('packageRoot is the package root', () => {
    expect(existsSync(join(packageRoot, 'package.json'))).toBe(true);
  });
  it('defaults to ~/.config/mdpress', () => {
    expect(mdpressHome()).toBe(join(homedir(), '.config', 'mdpress'));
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
    expect(userTemplatesDir()).toBe(join(homedir(), '.config', 'mdpress', 'templates'));
  });
});

describe('errors', () => {
  it('exitCodeFor: 2 for missing dependencies, 1 otherwise', () => {
    expect(exitCodeFor(new MdpressError('errors.dependenciesMissing', 'DEPENDENCY_MISSING', { list: 'x' }))).toBe(2);
    expect(exitCodeFor(new MdpressError('errors.formatMissing', 'BAD_INPUT'))).toBe(1);
    expect(exitCodeFor(new Error('x'))).toBe(1);
  });
});
