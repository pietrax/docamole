import type { TeamPreview, TeamSource } from '../../src/core/team-sources.js';
import type { Language } from '../../src/i18n/index.js';

export interface DesktopHandle {
  id: string;
  name: string;
}

export type Format = 'pdf' | 'docx';
type RenderSettings = { template: string; formats: Format[]; folder?: string; lang?: Language };
export type Result = { outputs: DesktopHandle[]; warnings: string[] };
export interface DocamoleDesktop {
  pickFiles(): Promise<DesktopHandle[]>;
  dropped(files: File[]): Promise<DesktopHandle[]>;
  chooseFolder(): Promise<DesktopHandle | null>;
  render(req: RenderSettings & { id: string }): Promise<Result>;
  reveal(id: string): Promise<void>;
  team: {
    list(): Promise<TeamSource[]>;
    pickZip(): Promise<TeamPreview | null>;
    refresh(id: string): Promise<TeamPreview>;
    inspect(url: string): Promise<TeamPreview>;
    apply(token: string): Promise<TeamSource>;
    forget(id: string): Promise<void>;
  };
}

declare global {
  interface Window { docamoleDesktop?: DocamoleDesktop }
}

export type Job = DesktopHandle & (
  | { state: 'ready' | 'working' }
  | { state: 'failed'; error: string }
  | { state: 'done'; result: Result }
);

export async function renderBatch(
  jobs: DesktopHandle[],
  render: DocamoleDesktop['render'],
  settings: RenderSettings,
  update: (index: number, job: Job) => void,
) {
  // Resolve each file independently so a broken input doesn't block its neighbours.
  for (const [index, { id, name }] of jobs.entries()) {
    update(index, { id, name, state: 'working' });
    try {
      const result = await render({ id, ...settings });
      update(index, { id, name, state: 'done', result });
    } catch (e) {
      update(index, { id, name, state: 'failed', error: e instanceof Error ? e.message : String(e) });
    }
  }
}
