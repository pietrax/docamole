import { useEffect, useState } from 'react';
import type { McpClient, McpSetup } from '../desktop';
import { useI18n } from '../i18n';
import '../mcp.css';

const icons = {
  folder: 'M3 19V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v11H3ZM3 10h18',
  test: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v4',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  check: 'm4 12 5 5L20 6',
  external: 'M14 4h6v6m0-6L10 14M9 5H4v15h15v-5',
  chat: 'M20 14a3 3 0 0 1-3 3h-7l-6 4V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3Z',
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={icons[name]} />
  </svg>;
}

function Copy({ value, label, compact = false }: { value: string; label: string; compact?: boolean }) {
  const { t } = useI18n();
  const [result, setResult] = useState('');
  useEffect(() => {
    if (result !== 'copied') return;
    const timer = setTimeout(() => setResult(''), 2200);
    return () => clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult('copied');
    } catch { setResult('copyError'); }
  }
  const message = result ? t('desktop.mcp.' + result) : '';
  return <>
    <button className={compact ? 'mcp-compact' : undefined} onClick={copy} aria-label={label} title={label}>
      <Icon name={result === 'copied' ? 'check' : 'copy'} />
      {!compact && (result === 'copied' ? message : label)}
    </button>
    <span role="status" className={result === 'copyError' ? 'error' : 'mcp-sr'}>{message}</span>
  </>;
}

const clients = [
  { id: 'claude', label: 'Claude Desktop' }, { id: 'chatgpt', label: 'ChatGPT' }, { id: 'codex', label: 'Codex' },
] as const;

export function McpInstructions({ client, setup }: { client: McpClient; setup: McpSetup | null }) {
  const { t } = useI18n();
  const [guideFailed, setGuideFailed] = useState(false);
  const format = client === 'claude' ? 'JSON' : 'TOML';
  const steps = {
    claude: ['claudeOpen', 'claudeMerge', 'claudeRestart'],
    chatgpt: ['gptOpen', 'gptFields', 'gptRestart'],
    codex: ['codexOpen', 'codexMerge', 'codexRestart'],
  }[client];
  function guide(id: McpClient, label: string) {
    return <button className="mcp-guide" onClick={async () => {
      setGuideFailed(false);
      try { await window.docamoleDesktop!.mcp!.openGuide(id); }
      catch { setGuideFailed(true); }
    }}>{t('desktop.mcp.' + label)}<Icon name="external" /></button>;
  }
  return <>
    <ol className="mcp-steps">
      {steps.map((step, index) => <li key={step}>
        {t('desktop.mcp.' + step)}
        {index === 1 && (!setup ? <p className="mcp-missing">{t('desktop.mcp.missing')}</p>
          : client === 'chatgpt' ? <div className="mcp-fields">
            {[setup.command, ...setup.args].map((value, i) => {
              const label = i ? t('desktop.mcp.argument', { number: i }) : t('desktop.mcp.command');
              return <div key={i}>
                <strong>{label}</strong>
                <code dir="ltr">{value}</code>
                <Copy compact label={t('desktop.mcp.copy', { field: label })} value={value} />
              </div>;
            })}
          </div> : <div className="mcp-config">
            <Copy value={setup[client]} label={t('desktop.mcp.copyConfig', { format })} />
            <details>
              <summary>{t('desktop.mcp.viewConfig', { format })}</summary>
              <pre dir="ltr">{setup[client]}</pre>
            </details>
          </div>)}
      </li>)}
    </ol>
    {guide(client === 'claude' ? 'claude' : 'codex', 'guide')}
    {client === 'chatgpt' && <details className="mcp-web">
      <summary>{t('desktop.mcp.web')}</summary>
      <p>{t('desktop.mcp.tunnel')}</p>
      <p>{t('desktop.mcp.plugin')}</p>
      {guide('chatgpt', 'tunnelGuide')}
    </details>}
    {guideFailed && <p className="error" role="alert">{t('desktop.mcp.guideError')}</p>}
  </>;
}

export function McpPage() {
  const { t } = useI18n();
  const mcp = window.docamoleDesktop?.mcp;
  const [client, setClient] = useState<McpClient>('claude');
  const [setup, setSetup] = useState<McpSetup | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [status, setStatus] = useState('');
  if (!mcp) return <p role="status">{t('desktop.mcp.packaged')}</p>;

  async function choose() {
    setChoosing(true);
    try {
      const picked = await mcp!.chooseProject();
      if (picked) {
        setSetup(picked);
        setStatus('');
      }
    } catch {
      setSetup(null);
      setStatus('folderError');
    } finally { setChoosing(false); }
  }

  async function test() {
    setStatus('testing');
    try { setStatus(await mcp!.test() ? 'tested' : 'testError'); }
    catch { setStatus('testError'); }
  }

  const busy = choosing || status === 'testing';
  const prompt = t('desktop.mcp.prompt');
  return <section className="mcp-page" aria-labelledby="mcp-title">
    <header>
      <h2 id="mcp-title">{t('desktop.mcp.title')}</h2>
      <p>{t('desktop.mcp.description')}</p>
    </header>
    <div className="mcp-grid">
      <section className="panel mcp-project" aria-labelledby="mcp-project-title">
        <h3 id="mcp-project-title"><Icon name="folder" />{t('desktop.mcp.folder')}</h3>
        <p id="mcp-scope">{t('desktop.mcp.scope')}</p>
        {setup && <code dir="ltr">{setup.folder}</code>}
        <button className={setup ? undefined : 'primary'} onClick={choose} aria-describedby="mcp-scope" disabled={busy}>
          {t(setup ? 'desktop.mcp.change' : 'desktop.mcp.choose')}
        </button>
        {setup && <button className="primary" onClick={test} disabled={busy}>
          <Icon name="test" />{t('desktop.mcp.test')}
        </button>}
        <p role="status" className={status.endsWith('Error') ? 'error' : 'mcp-status'}>
          {status && t('desktop.mcp.' + status)}
        </p>
        <p className="hint">{t('desktop.mcp.permissions')}</p>
      </section>
      <div className="panel mcp-client">
        <div className="mcp-switch" role="group" aria-label={t('desktop.mcp.assistant')}>
          {clients.map(({ id, label }) => <button key={id} aria-pressed={client === id} onClick={() => setClient(id)}>
            {label}
          </button>)}
        </div>
        <McpInstructions key={client + setup?.folder} client={client} setup={setup} />
        <section className="mcp-prompt" aria-labelledby="mcp-prompt-title">
          <div>
            <h3 id="mcp-prompt-title"><Icon name="chat" />{t('desktop.mcp.promptTitle')}</h3>
            <p>{prompt}</p>
          </div>
          <Copy key={prompt} value={prompt} label={t('desktop.mcp.copyPrompt')} />
        </section>
      </div>
    </div>
  </section>;
}
