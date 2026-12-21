import type { TeamPreview, TeamSource } from '../../src/core/team-sources.js';
import type { Language } from '../../src/i18n/index.js';

export interface DesktopHandle {
  id: string;
  name: string;
}

export type Format = 'pdf' | 'docx';
type RenderSettings = { template: string; formats: Format[]; folder?: string; lang?: Language };
export type Result = { outputs: DesktopHandle[]; warnings: string[] };
export interface UpdateStatus {
  current: string;
  available?: string;
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported';
  automatic: boolean;
  percent?: number;
  error?: 'check' | 'download' | 'install' | 'location' | 'mcp';
  platform: 'mac' | 'windows';
}

export interface DesktopUpdates {
  status(): Promise<UpdateStatus>;
  check(): Promise<UpdateStatus>;
  setAutomatic(enabled: boolean): Promise<UpdateStatus>;
  download(): Promise<UpdateStatus>;
  restart(): Promise<UpdateStatus>;
  onChange(listener: (state: UpdateStatus) => void): () => void;
  openRelease(): Promise<void>;
}

export interface McpSetup {
  folder: string;
  command: string;
  args: string[];
  claude: string;
  codex: string;
  platform: 'mac' | 'windows';
}

export type McpClient = 'claude' | 'chatgpt' | 'codex';

export interface DocamoleDesktop {
  mcp?: {
    chooseProject(): Promise<McpSetup | null>;
    test(): Promise<boolean>;
    openGuide(client: McpClient): Promise<void>;
  };
  updates?: DesktopUpdates;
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
