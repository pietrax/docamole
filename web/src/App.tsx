import { useEffect, useRef, useState } from 'react';
import { api, type DepStatus } from './api';
import { LanguageSelector, useI18n } from './i18n';
import { ConvertPage } from './pages/ConvertPage';
import { FilesPage } from './pages/FilesPage';
import { TeamPage } from './pages/TeamPage';
import { TemplatesPage } from './pages/TemplatesPage';

type Tab = 'files' | 'convert' | 'templates' | 'team';

export function App() {
  const { t: tr } = useI18n();
  const desktop = window.docamoleDesktop;
  const [tab, setTab] = useState<Tab>(desktop ? 'files' : 'convert');
  const [deps, setDeps] = useState<DepStatus[]>([]);
  const [choice, setChoice] = useState<string | null>(null);
  const dirty = useRef(false);

  function checkTools() {
    api.doctor().then(setDeps).catch(() => {});
  }

  useEffect(checkTools, []);

  const missing = deps.filter((d) => !d.ok);
  function navigate(next: Tab) {
    if (tab === next) return;
    if (dirty.current && !window.confirm(tr('desktop.discard'))) return;
    dirty.current = false;
    setTab(next);
  }
  const link = (next: Tab, label: string) => (
    <button aria-pressed={tab === next} onClick={() => navigate(next)}>{tr(label)}</button>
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
        </nav>
        <LanguageSelector />
      </header>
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
            select={setChoice} catalog={() => navigate('templates')} />
        </div>}
        <div hidden={tab !== 'convert'}><ConvertPage active={tab === 'convert'} /></div>
        {tab === 'templates' && <TemplatesPage
          onUse={desktop ? (template) => {
            setChoice(template.id);
            navigate('files');
          } : undefined}
          onDirtyChange={(value) => { dirty.current = value; }}
        />}
        {desktop && tab === 'team' && <TeamPage />}
      </main>
    </div>
  );
}
