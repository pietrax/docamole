import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { identityFor, requireAccepted, signApp } from '../desktop/apple.mjs';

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
  assert.match(signing.if, /outputs.ready == 'true'/);
  assert.deepEqual(signing.strategy.matrix.include.map(job => job.target), ['macos-arm64','macos-x64']);
  const access = signing.steps.filter(step => JSON.stringify(step).includes('secrets.'));
  assert.equal(access.length, 2);
  assert.deepEqual(Object.keys(access[0].env).sort(), ['APPLE_CERTIFICATE_BASE64','APPLE_CERTIFICATE_PASSWORD']);
  assert.deepEqual(Object.keys(access[1].env).sort(), ['APPLE_API_ISSUER_ID','APPLE_API_KEY_BASE64','APPLE_API_KEY_ID']);
  assert.match(signing.steps.at(-2).run, /--smoke-test/);
  assert.match(signing.steps.at(-1).with.name, /-notarized$/);
});

test('the Actions preflight distinguishes an unconfigured preview from an incomplete signing request',
  { skip: process.platform === 'win32' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'apple-configuration-'));
    const output = join(dir,'output');
    const config = jobs['apple-configuration'].steps[0].run;
    const complete = { CERT:'true', PASS:'true', KEY:'true', KEY_ID:'true', ISSUER:'true', TEAM:'true' };
    function run(flags) {
      writeFileSync(output,'');
      const result = spawnSync('/bin/bash', ['-c', config], {
        env: { ...Object.fromEntries(Object.keys(complete).map(k => [k, 'false'])), ...flags,
          GITHUB_OUTPUT:output, GITHUB_STEP_SUMMARY:join(dir,'summary') },
      });
      return [result.status, readFileSync(output,'utf8').trim()];
    }
    try {
      assert.deepEqual(run({REQUIRED:'false', TEAM:'true'}), [0,'ready=false']);
      assert.deepEqual(run({REQUIRED:'true'}), [1,'']);
      assert.deepEqual(run({...complete,REQUIRED:'true'}), [0,'ready=true']);
      for (const name of Object.keys(complete)) {
        assert.deepEqual(run({...complete, [name]:'false', REQUIRED:'false'}), [1,'']);
      }
    } finally { rmSync(dir, {recursive:true,force:true}); }
  });
