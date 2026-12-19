export type OptionMode = 'auto' | 'on' | 'off';

export function override(mode: OptionMode) {
  return mode === 'auto' ? undefined : mode === 'on';
}

export interface Choice {
  id: string;
  slug: string;
  revision: number;
}

/** Never silently replace a pinned template with another revision. */
export function matchesRef(t: Choice, ref: string): boolean {
  return [t.id, t.slug].some((key) => key === ref || `${key}@${t.revision}` === ref);
}
