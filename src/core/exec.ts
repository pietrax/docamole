import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';

let bundledTools: string | undefined;

/** Set by Electron before the first probe. Missing helpers must never fall back to PATH. */
export function useBundledTools(directory: string): void {
  if (!isAbsolute(directory)) throw new Error('Expected an absolute tool directory.');
  bundledTools = directory;
}

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string>;
  input?: string;
}

export interface RunResult {
  stdout: Buffer;
  stderr: string;
}

export class CommandError extends Error {
  constructor(
    readonly command: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(`${command} exited with code ${exitCode}: ${stderr.trim()}`);
    this.name = 'CommandError';
  }
}

export function run(command: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const executable = bundledTools && (command === 'pandoc' || command === 'typst')
      ? join(bundledTools, command + (process.platform === 'win32' ? '.exe' : ''))
      : command;
    const child = spawn(executable, args, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', reject);
    child.on('close', (code) => {
      const stderr = Buffer.concat(err).toString('utf8');
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr });
      else reject(new CommandError(command, code, stderr));
    });
    child.stdin.on('error', () => {
      /* the process may close stdin before reading it: not an error */
    });
    child.stdin.end(opts.input ?? '');
  });
}
