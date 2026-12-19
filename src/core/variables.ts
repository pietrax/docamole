import { MdpressError } from './errors.js';
import { parsePlaceholders, type Segment } from './theme.js';

export type Variables = Record<string, string>;

/** Custom fields remain literal, including Markdown punctuation and line breaks. */
export function readVariables(input: unknown): Variables | undefined {
  if (input === undefined) return undefined;
  const invalid = (field: string) => new MdpressError('errors.variablesInvalid', 'BAD_INPUT', { field });
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('variables');
  const entries = Object.entries(input).map(([key, value]) => {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key) ||
        !(typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value))) {
      throw invalid(`variables.${key}`);
    }
    return [key, String(value).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')];
  });
  return Object.fromEntries(entries);
}

/** Resolve only the plain parts of the template. Values never become page fields. */
export function parseBandText(text: string, variables?: Variables): Segment[] {
  const segments = parsePlaceholders(text);
  if (!variables) return segments;
  return segments.map((segment) => {
    if (segment.kind === 'field') return segment;
    const value = segment.value.replace(/\{([A-Za-z][A-Za-z0-9_-]*)\}/g, (token, key: string) =>
      Object.hasOwn(variables, key) ? variables[key] : token,
    );
    return { kind: 'text', value };
  });
}
