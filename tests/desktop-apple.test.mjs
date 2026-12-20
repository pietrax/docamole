import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { identityFor, requireAccepted, signApp, withSigningKeychain } from '../desktop/apple.mjs';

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

test('rejects invalid, pending, missing and malformed Apple results', () => {
  const id = 'a56d2c2f-94cb-4001-b8ce-c2673cd44444';
  assert.equal(requireAccepted(JSON.stringify({id, status:'Accepted'})), id);
  for (const response of [{ id, status: 'Invalid' }, { id, status: 'In Progress' }, { id }, { status: 'Accepted' }]) {
    assert.throws(() => requireAccepted(JSON.stringify(response)));
  }
  assert.throws(() => requireAccepted('not json'));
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
