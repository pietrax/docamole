import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import { buildWindowsUpdater, prepareWindowsUpdate } from '../desktop/update-windows.mjs';

const run = promisify(execFile);
const digest = data => createHash('sha256').update(data).digest('hex');
const current = '3.0.0';
const version = '3.0.1';

test('Windows refuses ambiguous package targets before touching files', async () => {
  for (const exePath of ['Docamole.exe', join(tmpdir(), 'other.exe')]) {
    await assert.rejects(prepareWindowsUpdate({
      exePath, zipPath: join(tmpdir(), 'new.zip'), current, version, sha256: digest('test'),
    }), { code: 'LOCATION' });
  }
});

// Run the actual Framework-compiled helper, without terminating the test
// runner. A small fixture stands in for Docamole.exe and records each start.
test('portable Windows updates', { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'docamole win ')));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 5 }));
  const root = join(temp, 'Docamole');
  const exePath = join(root, 'Docamole.exe');
  const marker = 'resources/DocamoleUpdate.sha256';
  const helper = 'resources/DocamoleUpdate.exe';
  const pkg = 'resources/app/package.json';
  const metadata = version => JSON.stringify({ name: 'docamole-desktop', main: 'desktop/main.mjs', version });
  await mkdir(join(root, 'resources/app'), { recursive: true });
  await writeFile(join(root, pkg), metadata(current));
  const fixture = join(temp, 'App.cs');
  await writeFile(fixture, `
    using System;
    using System.IO;
    class App {
      static void Main(string[] args) {
        if (args.Length > 0) Console.ReadLine();
        else File.WriteAllText("../restarted.txt", File.ReadAllText("resources/app/package.json"));
      }
    }
  `);
  await run(join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo', '/out:' + exePath, fixture]);
  await buildWindowsUpdater(root);

  async function release(invalidExe = false) {
    const target = await mkdtemp(join(temp, 'release-'));
    await mkdir(join(target, 'resources/app'), { recursive: true });
    await writeFile(join(target, pkg), metadata(version));
    await copyFile(join(root, helper), join(target, helper));
    if (invalidExe) await writeFile(join(target, 'Docamole.exe'), 'invalid');
    else await copyFile(exePath, join(target, 'Docamole.exe'));
    await run(join(target, helper), ['record', target]);
    const zip = new JSZip();
    for (const file of ['Docamole.exe', pkg, helper, marker]) zip.file(file, await readFile(join(target, file)));
    return zip;
  }

  async function download(zip) {
    const folder = await mkdtemp(join(temp, 'download-'));
    const zipPath = join(folder, 'Docamole.zip');
    const data = await zip.generateAsync({ type: 'nodebuffer' });
    await writeFile(zipPath, data);
    return { exePath, zipPath, current, version, sha256: digest(data) };
  }

  await t.test('rejects altered downloads, mismatched versions, traversal and unrelated files', async () => {
    await assert.rejects(prepareWindowsUpdate({ ...await download(await release()), sha256: digest('wrong') }));
    await assert.rejects(prepareWindowsUpdate({ ...await download(await release()), version: '4.0.0' }));
    await assert.rejects(prepareWindowsUpdate(await download((await release()).file('../../escape', 'x'))));
    assert.ok(!(await readdir(temp)).includes('escape'));
    const extra = join(root, 'private.md');
    await writeFile(extra, 'leave me alone');
    await assert.rejects(prepareWindowsUpdate(await download(await release())), { code: 'LOCATION' });
    assert.equal(await readFile(extra, 'utf8'), 'leave me alone');
    await rm(extra);
    const pending = await prepareWindowsUpdate(await download(await release()));
    const mcp = await open(join(root, marker), 'r');
    try {
      await assert.rejects(pending.restart(), { code: 'LOCATION' });
    } finally { await mcp.close(); }
    await assert.rejects(pending.restart()); // node.exe is not the installed Docamole.exe
    await pending.dispose();
    assert.ok(!(await readdir(temp)).some(name => name.startsWith('.docamole-')));
  });

  for (const broken of [true, false]) {
    await t.test(broken ? 'rolls back a failed launch' : 'replaces and reopens the app after exit', async t => {
      const args = await download(await release(broken));
      await prepareWindowsUpdate(args);
      const work = join(temp, (await readdir(temp)).find(name => name.startsWith('.docamole-')));
      const previous = await readFile(join(root, marker), 'utf8');
      const pending = await readFile(join(work, 'next', marker), 'utf8');
      const parent = spawn(exePath, ['running'], { cwd: root });
      t.after(() => parent.kill());
      await once(parent, 'spawn');
      const child = spawn(join(args.zipPath, '..', 'DocamoleUpdate.exe'),
        ['install', root, work, String(parent.pid), previous, pending], { cwd: temp });
      const exit = once(child, 'close');
      const ready = await Promise.race([
        once(child.stdout, 'data').then(([data]) => data[0]),
        exit.then(([code]) => 'exited with code ' + code),
      ]);
      assert.equal(ready, 1);
      assert.equal(await readFile(join(root, pkg), 'utf8'), metadata(current));
      parent.stdin.end('\n');
      assert.equal((await exit)[0], broken ? 1 : 0);
      const restarted = join(temp, 'restarted.txt');
      for (let i = 0; i < 100 && !(await readdir(temp)).includes('restarted.txt'); i++) await delay(50);
      assert.equal(await readFile(restarted, 'utf8'), metadata(broken ? current : version));
      await rm(restarted);
      if (broken) await rm(work, { recursive: true, force: true });
    });
  }
});
