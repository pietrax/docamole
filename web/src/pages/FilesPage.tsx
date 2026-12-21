import { useEffect, useRef, useState } from 'react';
import { api, type TemplateSummary } from '../api';
import { renderBatch, type DesktopHandle, type DocamoleDesktop, type Format, type Job } from '../desktop';
import { useI18n } from '../i18n';
import { matchesRef } from '../preferences';

interface FilesProps {
  desktop: DocamoleDesktop;
  active: boolean;
  toolsReady: boolean;
  choice: string | null;
  select: (id: string) => void;
  catalog: () => void;
  onBusyChange?: (busy: boolean) => void;
}

export function FilesPage({ desktop, active, toolsReady, choice, select, catalog, onBusyChange }: FilesProps) {
  const { lang, t: tr } = useI18n();
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [defaultRef, setDefaultRef] = useState('');
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [formats, setFormats] = useState<Format[]>(['pdf', 'docx']);
  const [folder, setFolder] = useState<DesktopHandle | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const selected = templates.find((t) => matchesRef(t, choice ?? defaultRef));
  const pending = jobs.filter((j) => j.state !== 'done');
  const working = jobs.findIndex((j) => j.state === 'working');
  const count = pending.length || jobs.length;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setReady(false);
    setLoadError(false);
    Promise.all([api.listTemplates(), api.preferences()]).then(([list, prefs]) => {
      if (cancelled) return;
      setTemplates(list);
      setDefaultRef(prefs.defaultTemplate);
      setReady(true);
    }).catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [active, attempt]);

  async function run(task: () => Promise<void>, failure = 'desktop.conversion.failed') {
    if (lock.current) return;
    lock.current = true;
    setError('');
    setBusy(true);
    onBusyChange?.(true);
    try {
      await task();
    } catch {
      setError(failure);
    } finally {
      lock.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  function add(files?: File[]) {
    void run(async () => {
      const picked = await (files ? desktop.dropped(files) : desktop.pickFiles());
      if (files && !picked.length) return setError('desktop.invalid');
      setJobs((list) => [...list, ...picked.map((file) => ({ ...file, state: 'ready' as const }))]);
    }, 'desktop.invalid');
  }

  function convert() {
    if (!toolsReady || !selected || !ready || !count || !formats.length) return;
    void run(async () => {
      // Retry only unfinished jobs. A fresh export of the entire queue is explicit.
      const batch = pending.length ? pending : jobs;
      const settings = { template: `${selected.id}@${selected.revision}`, formats, folder: folder?.id, lang };
      await renderBatch(batch, desktop.render, settings, (_, next) => {
        setJobs((list) => list.map((item) => item.id === next.id ? next : item));
      });
    });
  }

  return (
    <section className="files-page" aria-labelledby="files-title">
      <header>
        <h2 id="files-title">{tr('desktop.title')}</h2>
        <p>{tr('desktop.subtitle')}</p>
      </header>
      <div className="files-columns">
        <div>
          <button className={'files-drop' + (dragging ? ' over' : '') + (jobs.length ? ' compact' : '')}
            disabled={busy} onClick={() => add()}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) { e.dataTransfer.dropEffect = 'copy'; setDragging(true); }
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); add(Array.from(e.dataTransfer.files)); }}>
            <span className="files-art" aria-hidden="true">
              <img src="/docamole.png" width="172" height="172" alt="" />
            </span>
            <strong>{tr(jobs.length ? 'desktop.more' : 'desktop.drop')}</strong>
            <span className="files-types">.md &nbsp;·&nbsp; .markdown</span>
            <span className="files-browse">{tr('desktop.browse')}</span>
          </button>
          {error && <p className="error" role="alert">{tr(error)}</p>}
          {jobs.length > 0 && <section className="files-queue">
            <div className="files-line">
              <h3 aria-live="polite">{tr('desktop.progress', { done: jobs.length - pending.length, count: jobs.length })}</h3>
              <button className="files-action" disabled={busy} onClick={() => { setJobs([]); setError(''); }}>
                {tr('desktop.clear')}
              </button>
            </div>
            <ul>
              {jobs.map((job) => (
                <li key={job.id}>
                  <div className="files-line">
                    <bdi>{job.name}</bdi>
                    <span className={'files-state ' + job.state}>{tr('desktop.' + job.state)}</span>
                    <button className="files-remove" disabled={busy}
                      aria-label={tr('desktop.remove', { name: job.name })}
                      onClick={() => setJobs((list) => list.filter((item) => item.id !== job.id))}>×</button>
                  </div>
                  {job.state === 'failed' && <p role="alert" className="error">{job.error}</p>}
                  {job.state === 'done' && <>
                    {job.result.outputs.map((output) => (
                      <button key={output.id} className="files-action" title={tr('desktop.reveal')}
                        aria-label={tr('desktop.showFile', { name: output.name })}
                        onClick={() => desktop.reveal(output.id).catch(() => setError('desktop.conversion.reveal'))}>
                        <bdi>{output.name}</bdi> ↗
                      </button>
                    ))}
                    {job.result.warnings.map((warning, i) => <p className="files-warning" key={i}>{warning}</p>)}
                  </>}
                </li>
              ))}
            </ul>
          </section>}
        </div>

        <aside className="files-options panel" aria-label={tr('desktop.export')}>
          <div className="files-line">
            <label htmlFor="files-template">{tr('desktop.template')}</label>
            <button className="files-action" onClick={catalog}>{tr('desktop.catalog')} →</button>
          </div>
          <div className="files-template">
            <div className="files-preview" aria-hidden="true">
              {selected && <img key={selected.id + selected.revision}
                src={api.thumbnailUrl(selected.id, String(selected.revision))} alt=""
                onError={(e) => { e.currentTarget.hidden = true; }} />}
            </div>
            <div>
              <select id="files-template" disabled={!ready || busy} value={selected?.id ?? ''}
                onChange={(e) => select(e.target.value)}>
                {!selected && <option value="" disabled>{tr('desktop.chooseTemplate')}</option>}
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              {selected && <small>{tr('desktop.team.revision', { revision: selected.revision })} · {selected.slug}</small>}
            </div>
          </div>
          {loadError && <p className="error" role="alert">{tr('desktop.conversion.catalog')}{' '}
            <button onClick={() => setAttempt((n) => n + 1)}>{tr('desktop.team.retry')}</button></p>}
          {ready && !selected && <p className="error" role="alert">{tr('desktop.missing')}</p>}

          <fieldset disabled={busy}>
            <legend>{tr('desktop.formats')}</legend>
            <div className="files-formats">
              {(['pdf', 'docx'] as const).map((format) => (
                <label key={format}>
                  <input type="checkbox" checked={formats.includes(format)}
                    onChange={(e) => setFormats(e.target.checked ? [...formats, format] : formats.filter((f) => f !== format))} />
                  {format === 'pdf' ? 'PDF' : 'Word'} <small>.{format}</small>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="files-line">
            <span>{tr('desktop.save')}</span>
            {folder && <button className="files-action" disabled={busy} onClick={() => setFolder(null)}>{tr('desktop.reset')}</button>}
          </div>
          <button className="files-folder" disabled={busy}
            onClick={() => void run(async () => { const dir = await desktop.chooseFolder(); if (dir) setFolder(dir); }, 'desktop.conversion.folder')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M3 19V5q0-1 1-1h5l3 3h8q1 0 1 1v11q0 1-1 1H4q-1 0-1-1ZM3 10h18" />
            </svg>
            <bdi>{folder?.name ?? tr('desktop.sameFolder')}</bdi>
            <span>{tr('desktop.change')}</span>
          </button>
          <button className="primary files-submit" onClick={convert}
            disabled={busy || !toolsReady || !ready || !selected || !count || !formats.length}>
            {working >= 0 ? tr('desktop.converting', { name: jobs[working].name })
              : !formats.length ? tr('desktop.noFormat')
              : !count ? tr('desktop.export')
              : !pending.length ? tr('desktop.again')
              : tr('desktop.convert', { count })}
          </button>
          <p className="hint">{tr('desktop.safe')}</p>
        </aside>
      </div>
    </section>
  );
}
