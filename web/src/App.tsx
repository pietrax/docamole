import { useEffect, useRef, useState } from 'react';
import { api, type DepStatus } from './api';
import { LanguageSelector, useI18n } from './i18n';
import { Updates } from './components/Updates';
import { ConvertPage } from './pages/ConvertPage';
import { FilesPage } from './pages/FilesPage';
import { McpPage } from './pages/McpPage';
import { TeamPage } from './pages/TeamPage';
import { TemplatesPage } from './pages/TemplatesPage';

type Tab = 'files' | 'convert' | 'templates' | 'team' | 'mcp';

const icons = {
  files: 'M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 4h4',
  convert: 'M8 5H5v17h14V5h-3M8 3h8v4H8zM9 12h6m-3 0v6',
  templates: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  team: 'M12 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M16 4a4 4 0 0 1 0 8m2 3a4 4 0 0 1 4 4v2',
  mcp: 'M8 3v5m8-5v5M5 8h14M6 8v3a6 6 0 0 0 12 0V8m-6 9v4',
  updates: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5M12 16V8m-3 3 3-3 3 3',
};

function ToolbarIcon({ name }: { name: keyof typeof icons }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={icons[name]} />
  </svg>;
}

export function App() {
  const { t: tr } = useI18n();
  const desktop = window.docamoleDesktop;
  const [tab, setTab] = useState<Tab>(desktop ? 'files' : 'convert');
  const [deps, setDeps] = useState<DepStatus[]>([]);
  const [choice, setChoice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [filesBusy, setFilesBusy] = useState(false);
  const [paste, setPaste] = useState({ busy: false, draft: false });
  const updatesDialog = useRef<HTMLDialogElement>(null);

  function checkTools() {
    api.doctor().then(setDeps).catch(() => {});
  }

  useEffect(checkTools, []);

  const missing = deps.filter((d) => !d.ok);
  function navigate(next: Tab) {
    if (tab === next) return;
    if (dirty && !window.confirm(tr('desktop.discard'))) return;
    setDirty(false);
    setTab(next);
  }
  const link = (next: Tab, label: string) => (
    <button aria-pressed={tab === next} onClick={() => navigate(next)}>
      {desktop && <ToolbarIcon name={next} />}{tr(label)}
    </button>
  );

  return (
    <div className={desktop ? 'app desktop-app' : 'app'}>
      <header className="topbar">
        <h1 className="brand">
          <img src="/docamole.png" alt="" width="44" height="44" />
          docamole
        </h1>
        <nav>
          {desktop && link('files', 'desktop.files')}
          {link('convert', desktop ? 'desktop.text' : 'web.nav.convert')}
          {link('templates', 'web.nav.templates')}
          {desktop && link('team', 'desktop.shared')}
          {desktop && link('mcp', 'desktop.mcpTab')}
        </nav>
        {desktop?.updates ? <div className="desktop-settings">
          <button className="updates-button" aria-haspopup="dialog" aria-controls="app-updates"
            title={tr('desktop.updates.title')} aria-label={tr('desktop.updates.title')}
            onClick={() => updatesDialog.current?.showModal()}>
            <ToolbarIcon name="updates" />
            <span>{tr('desktop.updates.title')}</span>
          </button>
          <LanguageSelector />
        </div> : <LanguageSelector />}
      </header>
      {desktop?.updates && <Updates updates={desktop.updates} dialog={updatesDialog}
        busy={filesBusy || paste.busy} dirty={dirty || paste.draft} />}
      {missing.length > 0 && (
        <div className="banner" role="status">
          {desktop ? <>
            {tr('desktop.conversion.unavailable')}{' '}
            <button className="files-action" onClick={checkTools}>{tr('desktop.team.retry')}</button>
          </> : <>
            {tr('web.deps.missing', { names: missing.map((d) => d.name).join(', ') })}{' '}
            <a href="https://github.com/pietrax/docamole#installation" target="_blank" rel="noreferrer">{tr('web.deps.install')}</a>
          </>}
        </div>
      )}
      <main>
        {desktop && <div hidden={tab !== 'files'}>
          <FilesPage desktop={desktop} active={tab === 'files'} choice={choice} toolsReady={!missing.length}
            select={setChoice} catalog={() => navigate('templates')} onBusyChange={setFilesBusy} />
        </div>}
        <div hidden={tab !== 'convert'}><ConvertPage active={tab === 'convert'}
          onActivity={desktop?.updates ? setPaste : undefined} /></div>
        {tab === 'templates' && <TemplatesPage
          onUse={desktop ? (template) => {
            setChoice(template.id);
            navigate('files');
          } : undefined}
          onDirtyChange={setDirty}
        />}
        {desktop && tab === 'team' && <TeamPage />}
        {desktop && <div hidden={tab !== 'mcp'}><McpPage /></div>}
      </main>
    </div>
  );
}
