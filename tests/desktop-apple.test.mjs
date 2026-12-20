import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { identityFor, signApp, submitForNotarization, systemTools, withSigningKeychain } from '../desktop/apple.mjs';

const workflow = parse(readFileSync(new URL('../.github/workflows/desktop.yml', import.meta.url), 'utf8'));
const jobs = workflow.jobs;

test('only one Developer ID Application certificate for the expected team is accepted', () => {
  const sha = 'A'.repeat(40);
  const identity = '    1) ' + sha + ' "Developer ID Application: Example Company (TEST123456)"';
  assert.equal(identityFor(identity + '\n    1 valid identities found', 'TEST123456'), sha);
  for (const invalid of ['', identity.replace('Application', 'Installer'), identity.replace('TEST123456','TEST000000'),
    identity + '\n' + identity, identity + ' (CSSMERR_TP_CERT_EXPIRED)']) {
    assert.throws(() => identityFor(invalid,'TEST123456'));
  }
  assert.throws(() => signApp('Fake.app', { identity: '-', keychain: 'fake' }), /Developer ID/);
});

test('all signing tools including Gatekeeper are executable before requesting approval', () => {
  assert.equal(systemTools.spctl, '/usr/sbin/spctl');
  if (process.platform === 'darwin') {
    for (const path of Object.values(systemTools)) accessSync(path, constants.X_OK);
  }
});

const id = 'a56d2c2f-94cb-4001-b8ce-c2673cd44444';
const reply = value => ({ status: 0, stdout: JSON.stringify(value) });
const failed = { status: 1, stderr: 'network timeout SECRET', stdout: 'malformed SECRET' };
const immediate = { sleep: async () => {}, log: () => {} };

test('the status check retries a connection failure without resubmitting the app', async () => {
  const calls = [];
  const results = [reply({ id }), failed, reply({ id, status: 'In Progress' }), reply({ id, status: 'Accepted' })];
  const accepted = await submitForNotarization('bundle.zip', (...args) => {
    calls.push(args);
    return results.shift();
  }, immediate);
  assert.equal(accepted, id);
  assert.deepEqual(calls, [
    ['submit', 'bundle.zip', '--no-wait', ...(process.arch === 'x64' ? ['--no-s3-acceleration'] : [])],
    ['info', id], ['info', id], ['info', id],
  ]);
});

test('only an explicit acceptance for this submission can pass', async () => {
  for (const result of [reply({ id }), reply({ status: 'Accepted' }), reply({ id, status: 'Unexpected' }),
    reply({ id: 'b' + id.slice(1), status: 'Accepted' }), { ...failed, stdout: reply({ id, status: 'Accepted' }).stdout },
    { status: 0, stdout: 'malformed SECRET' }]) {
    const request = action => action === 'submit' ? reply({ id }) : result;
    await assert.rejects(submitForNotarization('bundle.zip', request, immediate),
      error => !error.message.includes('SECRET') && /Apple/.test(error.message));
  }
  for (const invalid of [failed, reply({}), reply({ id: 'bad' })]) {
    await assert.rejects(submitForNotarization('bundle.zip', () => invalid, immediate),
      error => /No valid Apple submission ID/.test(error.message) && !error.message.includes('SECRET'));
  }
});

test('rejection reports only a limited issue description without dumping the notary log', async () => {
  const request = action => ({
    submit: reply({ id }), info: reply({ id, status: 'Invalid' }),
    log: reply({ issues: [{ message: 'Missing secure timestamp SECRET', path: 'SECRET/Docamole.app/Contents/MacOS/Docamole' }] }),
  })[action];
  await assert.rejects(submitForNotarization('bundle.zip', request, immediate),
    error => error.message.includes(id) && error.message.includes('timestamp in Docamole') && !error.message.includes('SECRET'));
});

test('an unfinished submission times out without signing off on the result', async () => {
  let time = 0;
  const request = () => reply({ id, status: 'In Progress' });
  const clock = { ...immediate, sleep: async ms => { time += ms; }, now: () => time };
  await assert.rejects(submitForNotarization('bundle.zip', request, clock),
    /Timed out waiting/);
  assert.equal(time, 45 * 60_000);
});

test('only the protected signing steps use keys, and notarized uploads follow the smoke test', () => {
  assert.ok(!JSON.stringify(jobs.package).includes('secrets.'));
  const signing = jobs['apple-distribution'];
  assert.equal(signing.environment, 'apple-signing');
  assert.deepEqual(Object.keys(jobs).filter(name => jobs[name].environment), ['apple-distribution']);
  assert.equal(signing.needs, 'package');
  assert.match(signing.if, /github\.repository == 'pietrax\/docamole'/);
  assert.match(signing.if, /github\.ref == 'refs\/heads\/feature\/v3-desktop'/);
  assert.match(signing.if, /github\.event_name == 'workflow_dispatch' && inputs.sign_macos/);
  assert.deepEqual(signing.strategy.matrix.include.map(job => job.target), ['macos-arm64','macos-x64']);
  const [check, ...rest] = signing.steps;
  assert.equal(Object.keys(check.env).length, 5);
  for (const value of Object.values(check.env)) assert.match(value, /secrets\.APPLE_[A-Z0-9_]+ != ''/);
  const access = rest.filter(step => JSON.stringify(step).includes('secrets.'));
  assert.equal(access.length, 2);
  assert.deepEqual(Object.keys(access[0].env).sort(), ['APPLE_CERTIFICATE_BASE64','APPLE_CERTIFICATE_PASSWORD']);
  assert.deepEqual(Object.keys(access[1].env).sort(), ['APPLE_API_ISSUER_ID','APPLE_API_KEY_BASE64','APPLE_API_KEY_ID']);
  assert.match(signing.steps.at(-2).run, /--smoke-test/);
  assert.match(signing.steps.at(-1).with.name, /-notarized$/);
});

test('either approved runner fails closed when any signing setting is missing',
  { skip: process.platform === 'win32' }, () => {
    const config = jobs['apple-distribution'].steps[0].run;
    const complete = { CERT:'true', PASS:'true', KEY:'true', KEY_ID:'true', ISSUER:'true', APPLE_TEAM_ID:'TEST123456' };
    const check = env => spawnSync('/bin/bash', ['-c', config], { env }).status;
    assert.equal(check(complete), 0);
    for (const name of Object.keys(complete)) {
      assert.equal(check({ ...complete, [name]: name === 'APPLE_TEAM_ID' ? '' : 'false' }), 1);
    }
    assert.equal(check({}), 1);
  });

test('signing uses the temporary keychain and restores the original list even on error', () => {
  const temp = '/tmp/build/temporary.keychain-db';
  const original = ['/Users/Runner Account/login.keychain-db', '/Library/Keychains/System.keychain'];
  for (const paths of [original, []]) {
    for (const failure of [false, true]) {
      const events = [];
      const list = ['list-keychains', '-d', 'user'];
      function security(...args) {
        events.push(args);
        if (args[0] === 'list-keychains' && args.length === 3) {
          return paths.map(path => '    ' + JSON.stringify(path)).join('\n');
        }
      }
      const execute = () => withSigningKeychain(security, temp, 'dummy', () => {
        events.push(['sign']);
        if (failure) throw new Error('test failure');
      });
      if (failure) assert.throws(execute, /test failure/);
      else execute();
      assert.deepEqual(events, [
        list, ['create-keychain', '-p', 'dummy', temp],
        [...list, '-s', temp, ...paths], ['sign'],
        [...list, '-s', ...paths], ['delete-keychain', temp],
      ]);
    }
  }
});

test('the temporary keychain is deleted even if restoring the search list fails', () => {
  let deleted = false;
  function security(...args) {
    if (args[0] === 'list-keychains' && args.length === 3) return '';
    if (args[0] === 'list-keychains' && args.length === 4) throw new Error('restore failed');
    if (args[0] === 'delete-keychain') deleted = true;
  }
  assert.throws(() => withSigningKeychain(security, '/tmp/test', 'dummy', () => {}), /restore failed/);
  assert.equal(deleted, true);
});
