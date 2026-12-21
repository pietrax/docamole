import type { Template } from '../../src/core/theme.js';
import { t, type Language } from '../../src/i18n/index.js';

export type { Template };
export type TemplateSummary = Template & { builtin: boolean; hasLogo: boolean };

export interface Issue {
  path: string;
  key: string;
  params: Record<string, string | number>;
  message: string;
}

export interface DepStatus {
  name: string;
  found: boolean;
  version: string | null;
  min: string;
  ok: boolean;
}

export interface RenderBody {
  markdown: string;
  filename: string;
  template?: string;
  format: 'pdf' | 'docx';
  toc?: boolean;
  offline?: boolean;
  cover?: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issues: Issue[] = [],
  ) {
    super(message);
  }
}

let currentLanguage: Language = 'en';

/** Language sent to the server so its error messages come back translated. */
export function setApiLanguage(lang: Language): void {
  currentLanguage = lang;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-docamole', '1');
  headers.set('x-docamole-lang', currentLanguage);
  if (typeof init.body === 'string') headers.set('content-type', 'application/json');
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(t('web.errors.network', {}, currentLanguage), 0);
  }
  if (!res.ok) {
    let body: { error?: string; errors?: Issue[] } = {};
    try {
      body = await res.json();
    } catch {
      /* not a JSON response */
    }
    throw new ApiError(body.error ?? t('web.errors.http', { status: res.status }, currentLanguage), res.status, body.errors ?? []);
  }
  return res;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  return (await request(path, init)).json() as Promise<T>;
}

function filenameFrom(res: Response, fallback: string): string {
  const header = res.headers.get('content-disposition') ?? '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(header);
  if (!m) return fallback;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return fallback;
  }
}

function warningsFrom(res: Response): string[] {
  const header = res.headers.get('x-docamole-warnings');
  if (!header) return [];
  try {
    return JSON.parse(decodeURIComponent(header)) as string[];
  } catch {
    return [];
  }
}

async function encodeFonts(files: File[]) {
  // Enforce the upload limits before reading any files into the renderer.
  if (
    files.length > 24 ||
    files.reduce((total, file) => total + file.size, 0) > 3 * 1024 * 1024 ||
    files.some((file) => file.size > (/\.txt$/i.test(file.name) ? 64 * 1024 : 2 * 1024 * 1024))
  ) throw new ApiError(t('web.editor.fontLimit', {}, currentLanguage), 413);
  if (files.length && !files.some((file) => /\.ttf$/i.test(file.name))) {
    throw new ApiError(t('web.editor.fontRequired', {}, currentLanguage), 400);
  }
  return Promise.all(files.map(async (file) => {
    if (!/\.(ttf|txt)$/i.test(file.name)) throw new ApiError(t('errors.fontInvalid', { file: file.name }, currentLanguage), 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    // Keep each spread below the browser's function argument limit.
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { file: file.name, data: btoa(binary) };
  }));
}

export const api = {
  preferences: () => json<{ defaultTemplate: string; offlineRequired: boolean }>('/api/preferences'),
  setDefault: (ref: string) => json<{ defaultTemplate: string }>('/api/default-template', {
    method: 'PUT', body: JSON.stringify({ ref }),
  }),
  listTemplates: () => json<TemplateSummary[]>('/api/templates'),
  createTemplate: (slug: string, name: string) =>
    json<TemplateSummary>('/api/templates', { method: 'POST', body: JSON.stringify({ slug, name }) }),
  duplicateTemplate: (from: string, slug: string, name: string) =>
    json<TemplateSummary>('/api/templates', { method: 'POST', body: JSON.stringify({ from, slug, name }) }),
  updateTemplate: (ref: string, template: Template) =>
    json<TemplateSummary>(`/api/templates/${ref}`, { method: 'PUT', body: JSON.stringify(template) }),
  deleteTemplate: async (ref: string) => {
    await request(`/api/templates/${ref}`, { method: 'DELETE' });
  },
  uploadLogo: (ref: string, file: File) =>
    json<TemplateSummary>(`/api/templates/${ref}/logo`, { method: 'PUT', body: file, headers: { 'content-type': file.type } }),
  templateFonts: (ref: string) => json<string[]>(`/api/templates/${ref}/fonts`),
  setTemplateFonts: async (ref: string, files: File[]) =>
    json<TemplateSummary>(`/api/templates/${ref}/fonts`, { method: 'PUT', body: JSON.stringify({ files: await encodeFonts(files) }) }),
  importTemplate: (file: File, update = false) =>
    json<TemplateSummary>(`/api/templates/import?update=${update}`, { method: 'POST', body: file, headers: { 'content-type': 'application/zip' } }),
  exportUrl: (ref: string) => `/api/templates/${ref}/export`,
  logoUrl: (ref: string, v: string) => `/api/templates/${ref}/logo?v=${encodeURIComponent(v)}`,
  thumbnailUrl: (ref: string, v: string) => `/api/templates/${ref}/thumbnail.png?v=${encodeURIComponent(v)}`,
  preview: async (template: Template, ref: string) =>
    (await request('/api/preview', { method: 'POST', body: JSON.stringify({ template, ref }) })).blob(),
  render: async (body: RenderBody) => {
    const res = await request('/api/render', { method: 'POST', body: JSON.stringify(body) });
    const fallback = `${body.filename.replace(/\.(md|markdown)$/i, '')}.${body.format}`;
    return { blob: await res.blob(), filename: filenameFrom(res, fallback), warnings: warningsFrom(res) };
  },
  settings: () => json<{ language: string }>('/api/settings'),
  saveSettings: (s: { language: Language }) =>
    json<{ language: string }>('/api/settings', { method: 'PUT', body: JSON.stringify(s) }),
  fonts: () => json<string[]>('/api/fonts'),
  doctor: () => json<DepStatus[]>('/api/doctor'),
};
