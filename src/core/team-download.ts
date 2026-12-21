import { lookup } from 'node:dns';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

// The compressed archive limit includes the manifest, logo, fonts and licenses.
export const MAX_ARCHIVE = 3 * 1024 * 1024;

export function teamURL(value: string, redirect = false): URL {
  try {
    if (typeof value !== 'string' || value.length > (redirect ? 8192 : 2048)) throw new Error();
    const raw = value.trim();
    if (!/^https:\/\//i.test(raw) || /[\\\r\n\t]/.test(raw)) throw new Error();
    const url = new URL(raw);
    // Require a public DNS name so every connection uses the checked lookup below.
    const host = url.hostname.replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !host.includes('.') || host.split('.').some((label) => !label) ||
        isIP(host) || host.startsWith('[') || /\.(localhost|local|internal)$/i.test(host) ||
        url.hash || (!redirect && /[?#]/.test(url.href))) throw new Error();
    return url;
  } catch {
    throw new Error('Use a public HTTPS link to an exported template ZIP without credentials, query strings or fragments.');
  }
}

// Private, loopback, link-local, carrier NAT, platform, documentation and reserved networks.
const blocked = new BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blocked.addSubnet(prefix, bits);
for (const [prefix, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) blocked.addSubnet(prefix, bits, 'ipv6');

export function publicAddress(ip: string): boolean {
  if (isIP(ip) === 4) return !blocked.check(ip, 'ipv4');
  // Only global IPv6 unicast (2000::/3), excluding special ranges above.
  return isIP(ip) === 6 && /^[23][a-f0-9]{3}:/i.test(ip) && !ip.includes('%') && !blocked.check(ip, 'ipv6');
}

// Validate the actual addresses supplied to the TLS socket. Never resolve a
// second time after validation. The hostname still drives SNI and verification.
const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { all: true }, (err, addresses) => {
    if (err || !addresses.length || !addresses.every(({ address }) => publicAddress(address))) {
      done(new Error('A public host is required.'), '');
    } else if (options.all) {
      done(null, addresses);
    } else {
      done(null, addresses[0].address, addresses[0].family);
    }
  });
};

function request(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    get(url, { agent: false, lookup: publicLookup, signal, headers: { 'User-Agent': 'Docamole' } }, resolve)
      .on('error', reject);
  });
}

export async function boundedBytes(stream: AsyncIterable<Buffer>, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error('Template size limit exceeded.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function downloadTemplate(source: string, send = request): Promise<Buffer> {
  let url = teamURL(source);
  const signal = AbortSignal.timeout(15_000);
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const response = await send(url, signal);
      try {
        if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
          // A public download host may return a temporary signed redirect.
          // Never persist that URL or pass credentials to another host.
          url = teamURL(new URL(response.headers.location, url).href, true);
          continue;
        }
        if (response.statusCode !== 200 || Number(response.headers['content-length']) > MAX_ARCHIVE) break;
        return await boundedBytes(response, MAX_ARCHIVE);
      } finally {
        response.destroy();
      }
    }
  } catch {
    // Network diagnostics can contain signed redirects. Keep them out of IPC.
  }
  throw new Error('Could not download the template. Check the public HTTPS link and the 3 MiB size limit.');
}
