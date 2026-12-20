import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { downloadTemplate, MAX_ARCHIVE, publicAddress, teamURL } from '../src/core/team-download.js';

const link = 'https://example.com/report.zip';

function reply(statusCode: number, headers = {}, body: Buffer[] = []) {
  return Object.assign(Readable.from(body), { statusCode, headers }) as IncomingMessage;
}

describe('Team download policy', () => {
  it('only accepts direct, shareable HTTPS URLs, without credentials or IP literals', () => {
    expect(teamURL('  HTTPS://EXAMPLE.com:443/report.zip ').href).toBe(link);
    for (const bad of [
      'http://example.com/a', 'file:///team', 'https://user:pass@example.com/', 'https://example.com:8080/a',
      'https://localhost/a', 'https://test.local/a', 'https://localhost./a', 'https://team.internal/a',
      'https://127.0.0.1/a', 'https://2130706433/', 'https://[::1]/a', 'https://127.1/a',
      'https:example.com/path', 'https://example..com/path', link + '?token=123', link + '#password', link + '?',
    ]) expect(() => teamURL(bad)).toThrow(/public HTTPS/);
  });

  it('restricts socket resolution to public unicast addresses', () => {
    for (const addr of [
      '::1', '::', '::ffff:7f00:1', 'fc00::1', 'fe80::1', 'ff02::1', '64:ff9b::a00:1', '2002::1', '2001:db8::1',
      '0.0.0.0', '127.1.2.3', '10.0.1.2', '169.254.169.254', '168.63.129.16', '192.168.10.1',
      '172.20.1.2', '100.64.1.1', '192.0.2.1', '198.18.1.1', '203.0.113.1', '224.0.0.1', '255.255.255.255',
    ]) expect(publicAddress(addr), addr).toBe(false);
    expect(publicAddress('1.1.1.1')).toBe(true);
    expect(publicAddress('2606:4700:4700::1111')).toBe(true);
  });

  it('checks redirects at each hop and always keeps a single deadline', async () => {
    const next = 'https://cdn.example.com/report.zip?signature=temporary';
    const send = vi.fn(async (url: URL, _signal: AbortSignal) =>
      url.href === link ? reply(302, { location: next }) : reply(200, {}, [Buffer.from('abc'), Buffer.from('123')]));
    expect(await downloadTemplate(link, send)).toEqual(Buffer.from('abc123'));
    expect(send.mock.calls.map(([url]) => url.href)).toEqual([link, next]);
    expect(send.mock.calls[0][1]).toBe(send.mock.calls[1][1]);
    for (const location of ['http://example.com/', 'https://[::1]/', 'https://host.local/', 'https://x:y@example.com/']) {
      const bad = vi.fn(async () => reply(307, { location }));
      await expect(downloadTemplate(link, bad)).rejects.toThrow(/Could not download/);
      expect(bad).toHaveBeenCalledTimes(1);
    }
    const loop = vi.fn(async () => reply(301, { location: '/next' }));
    await expect(downloadTemplate(link, loop)).rejects.toThrow(/Could not download/);
    expect(loop).toHaveBeenCalledTimes(4);
  });

  it('limits received bytes even with a false length and never echoes private diagnostics', async () => {
    for (const message of [
      reply(403), reply(200, { 'content-length': String(MAX_ARCHIVE + 1) }),
      reply(200, { 'content-length': '10' }, [Buffer.alloc(MAX_ARCHIVE), Buffer.alloc(1)]),
    ]) {
      await expect(downloadTemplate(link, async () => message)).rejects.toThrow(/Could not download/);
      expect(message.destroyed).toBe(true);
    }
    await expect(downloadTemplate(link, async () => { throw new Error('signed-url-secret'); }))
      .rejects.not.toThrow(/signed-url-secret/);
  });
});
