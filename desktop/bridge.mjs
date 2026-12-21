import { randomUUID } from 'node:crypto';
import { basename, extname, isAbsolute, join } from 'node:path';
import { ID_RE } from '../dist/core/theme.js';
import { isLanguage, t } from '../dist/i18n/index.js';

export const HOME = 'docamole://app/';
const MAX_BODY = 6 * 1024 * 1024;
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self'", "connect-src 'self'", "img-src 'self' data: blob:",
  'frame-src blob:', "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');

// Keep mutations in one queue even if the user reopens the window on macOS.
export function serialQueue() {
  let tail = Promise.resolve();
  return task => {
    const pending = tail.then(task);
    tail = pending.catch(() => {});
    return pending;
  };
}

// Dispatch the existing editor and API in-process. No TCP listener or filesystem
// protocol and no proxying of arbitrary headers, URLs or renderer credentials.
export function serveDesktop(server, serial) {
  return async request => {
    const { method, url, headers } = request;
    if (!url.startsWith(HOME)) return new Response(null, { status: 403 });
    const { pathname, search } = new URL(url);
    if (pathname.startsWith('//') || pathname.includes('\\')) return new Response(null, { status: 400 });
    const write = !['GET', 'HEAD'].includes(method);
    if (write && (!['PUT', 'POST', 'DELETE'].includes(method) ||
      !pathname.startsWith('/api/') || headers.get('x-docamole') !== '1')) {
      return new Response(null, { status: 403 });
    }

    const incoming = { host: '127.0.0.1' };
    for (const key of ['content-type', 'x-docamole', 'x-docamole-lang']) {
      if (headers.has(key)) incoming[key] = headers.get(key);
    }
    let payload;
    if (write && request.body) {
      const chunks = [];
      let total = 0;
      for await (const chunk of request.body) {
        total += chunk.byteLength;
        if (total > MAX_BODY) return new Response(null, { status: 413 });
        chunks.push(chunk);
      }
      payload = Buffer.concat(chunks);
    }
    const send = () => server.inject({ method, url: pathname + search, headers: incoming, payload });
    const reply = await (write ? serial(send) : send());
    const out = new Headers({
      'content-security-policy': reply.headers['content-security-policy'] || CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    for (const key of ['content-type', 'content-disposition', 'x-docamole-warnings', 'cache-control']) {
      if (reply.headers[key]) out.set(key, reply.headers[key]);
    }
    const body = method === 'HEAD' || [204, 205, 304].includes(reply.statusCode) ? null : reply.rawPayload;
    return new Response(body, { status: reply.statusCode, headers: out });
  };
}

export function trustedSender(event, contents) {
  const frame = event.senderFrame;
  return Boolean(contents && !contents.isDestroyed() && event.sender === contents &&
    frame && frame === contents.mainFrame && frame.url.split('#')[0] === HOME);
}

function string(value, maxLength = 256) {
  if (typeof value !== 'string' || !value || value.length > maxLength) throw Error('Invalid argument.');
  return value;
}

function teamId(value) {
  if (!ID_RE.test(string(value))) throw Error('Invalid template ID.');
  return value;
}

// File handles are opaque to the renderer. A selected file grants permission
// to render that file, not to choose a different source or output directory.
export function desktopActions({ serial, team, pickFiles, chooseFolder, pickZip, renderFile, reveal }) {
  const files = new Map();
  const folders = new Map();
  const outputs = new Map();
  function remember(map, path) {
    const id = randomUUID();
    map.set(id, path);
    return { id, name: basename(path) || path };
  }
  function resolve(map, id, lang) {
    const path = map.get(string(id));
    if (!path) throw Error(t('desktop.conversion.selectAgain', {}, lang));
    return path;
  }
  function register(paths) {
    if (!Array.isArray(paths) || paths.length > 200) throw Error('Select up to 200 Markdown files at once.');
    if (!paths.every(path => typeof path === 'string' && isAbsolute(path) && /\.(md|markdown)$/i.test(path))) {
      throw Error('Choose Markdown files (.md or .markdown) from this computer.');
    }
    return [...new Set(paths)].map(path => remember(files, path));
  }
  return {
    pickFiles: async () => register(await pickFiles()),
    dropped: register, // only paths from webUtils.getPathForFile in the isolated preload
    chooseFolder: async () => {
      const folder = await chooseFolder();
      return folder ? remember(folders, folder) : null;
    },
    render: async ({ id, template, formats, folder, lang }) => {
      if (lang !== undefined && !isLanguage(lang)) throw Error('Invalid language.');
      if (!Array.isArray(formats) || !formats.length || formats.length > 2 ||
        !formats.every(kind => kind === 'pdf' || kind === 'docx') || new Set(formats).size !== formats.length) {
        throw Error(t('desktop.conversion.options', {}, lang));
      }
      const options = {
        file: resolve(files, id, lang), template: string(template), formats,
        outputDir: folder === undefined ? undefined : resolve(folders, folder, lang),
        ...(lang === undefined ? {} : { lang }),
      };
      const result = await serial(() => renderFile(options));
      return { outputs: result.outputs.map(path => remember(outputs, path)), warnings: result.warnings };
    },
    reveal: id => reveal(resolve(outputs, id)),
    list: () => team.list(),
    inspect: url => team.inspect(string(url, 4096)),
    pickZip: async () => {
      const path = await pickZip();
      if (!path) return null;
      if (!isAbsolute(path) || extname(path).toLowerCase() !== '.zip') throw Error('Choose a Docamole ZIP file.');
      return team.inspectFile(path);
    },
    refresh: id => team.refresh(teamId(id)),
    apply: token => serial(() => team.apply(string(token))),
    forget: id => serial(() => team.forget(teamId(id))),
  };
}

// Keep the editor's existing download links. Never skip the native save dialog.
export function saveOptions(url, name, downloads) {
  const zip = /^docamole:\/\/app\/api\/templates\/[\w-]+\/export$/.test(url);
  const doc = url.startsWith('blob:' + HOME);
  const extension = extname(name).slice(1).toLowerCase();
  if (!(zip && extension === 'zip') && !(doc && ['pdf', 'docx'].includes(extension))) return null;
  const safe = name.replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '_');
  return {
    defaultPath: join(downloads, safe),
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
  };
}
