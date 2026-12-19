import { useEffect, useState } from 'react';
import mascot from '../../assets/brand/docamole.png';
import { api, type DepStatus } from './api';
import { LanguageSelector, useI18n } from './i18n';
import { ConvertPage } from './pages/ConvertPage';
import { TemplatesPage } from './pages/TemplatesPage';

type Tab = 'convert' | 'templates';

export function App() {
  const { t: tr } = useI18n();
  const [tab, setTab] = useState<Tab>('convert');
  const [deps, setDeps] = useState<DepStatus[]>([]);

  useEffect(() => {
    api.doctor().then(setDeps).catch(() => setDeps([]));
  }, []);

  const missing = deps.filter((d) => !d.ok);

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="brand">
          <img src={mascot} alt="" width="44" height="44" />
          docamole
        </h1>
        <nav>
          <button aria-pressed={tab === 'convert'} onClick={() => setTab('convert')}>
            {tr('web.nav.convert')}
          </button>
          <button aria-pressed={tab === 'templates'} onClick={() => setTab('templates')}>
            {tr('web.nav.templates')}
          </button>
        </nav>
        <LanguageSelector />
      </header>
      {missing.length > 0 && (
        <div className="banner">
          {tr('web.deps.missing', { names: missing.map((d) => d.name).join(', ') })} <a href="https://github.com/pietrax/docamole#installation" target="_blank" rel="noreferrer">{tr('web.deps.install')}</a>
        </div>
      )}
      <main>
        <div hidden={tab !== 'convert'}><ConvertPage active={tab === 'convert'} /></div>
        {tab === 'templates' && <TemplatesPage />}
      </main>
    </div>
  );
}
