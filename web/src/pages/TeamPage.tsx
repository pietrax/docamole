import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import '../team.css';

type Team = NonNullable<Window['docamoleDesktop']>['team'];
type Source = Awaited<ReturnType<Team['list']>>[number];
type Preview = Awaited<ReturnType<Team['inspect']>>;

export function TeamPage() {
  const { t: tr } = useI18n();
  const team = window.docamoleDesktop!.team;
  const [sources, setSources] = useState<Source[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  const failure = tr('desktop.team.failed');
  useEffect(() => {
    let active = true;
    setError('');
    team.list().then(
      (list) => { if (active) setSources(list); },
      (e) => { if (active) setError(e instanceof Error ? e.message : failure); },
    );
    return () => { active = false; };
  }, [team, attempt, failure]);

  useEffect(() => {
    if (preview) dialog.current?.showModal();
    else dialog.current?.close();
  }, [preview]);

  async function run(label: string, operation: () => Promise<void>) {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(label);
    try {
      await operation();
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : failure);
    } finally {
      setBusy('');
    }
  }

  function inspect(load: () => Promise<Preview | null>) {
    void run(tr('desktop.team.checking'), async () => {
      const item = await load();
      if (!item) return;
      if (item.action === 'current') {
        setNotice(tr('desktop.team.current', { name: item.name, revision: item.revision }));
      } else {
        setPreview(item);
      }
    });
  }

  function apply(item: Preview) {
    void run(tr('desktop.team.saving'), async () => {
      const saved = await team.apply(item.token);
      setSources((list) => [...(list ?? []).filter((s) => s.id !== saved.id), saved]);
      setPreview(null);
      if (link.trim() === item.url) setLink('');
      setNotice(tr('desktop.team.saved', { name: saved.name, revision: saved.revision }));
    });
  }

  function forget(item: Source) {
    if (!window.confirm(tr('desktop.team.confirmDisconnect', { name: item.name }))) return;
    void run(tr('desktop.team.disconnecting'), async () => {
      await team.forget(item.id);
      setSources((list) => (list ?? []).filter((s) => s.id !== item.id));
      setNotice(tr('desktop.team.disconnected', { name: item.name }));
    });
  }

  function copy(item: Source) {
    void run(tr('desktop.team.copying'), async () => {
      try {
        await navigator.clipboard.writeText(item.url);
        setNotice(tr('desktop.team.copied', { name: item.name }));
      } catch {
        throw new Error(tr('desktop.team.clipboardError'));
      }
    });
  }

  const currentRevision = preview?.currentRevision;
  const updating = preview?.action === 'update' && currentRevision != null;
  const action = updating ? tr('desktop.team.update')
    : currentRevision != null ? tr('desktop.team.connect') : tr('desktop.team.add');

  return (
    <section className="team-page" aria-labelledby="team-title">
      <header>
        <h2 id="team-title">{tr('desktop.team.title')}</h2>
        <p>{tr('desktop.team.description')}</p>
      </header>
      <div className="team-layout">
        <div>
          <div className="panel">
            <section className="team-folder" aria-labelledby="team-folder-title">
              <div>
                <h3 id="team-folder-title">{tr('desktop.team.shared')}</h3>
                <p id="team-folder-help" className="hint">{tr('desktop.team.zipHint')}</p>
              </div>
              <button type="button" className="primary" aria-describedby="team-folder-help"
                disabled={!sources || !!busy} onClick={() => inspect(() => team.pickZip())}>
                {tr('desktop.team.pick')}
              </button>
            </section>
            <form onSubmit={(event) => {
              event.preventDefault();
              inspect(() => team.inspect(link.trim()));
            }}>
              <label htmlFor="team-url">{tr('desktop.team.link')}</label>
              <div className="team-controls">
                <input id="team-url" type="url" required autoComplete="off" spellCheck={false}
                  placeholder="https://example.com/team/report.zip" aria-describedby="team-help"
                  value={link} onChange={(e) => setLink(e.target.value)} disabled={!!busy} />
                <button type="submit" disabled={!sources || !link.trim() || !!busy}>
                  {tr('desktop.team.preview')}
                </button>
              </div>
              <p className="hint" id="team-help">{tr('desktop.team.hint')}</p>
            </form>
          </div>

          <p role="status" className="team-status">{busy || notice || (!sources && !error ? tr('desktop.team.loading') : '')}</p>
          {error && <p role="alert" className="error">{error}</p>}
          {!sources && error && <button onClick={() => setAttempt((n) => n + 1)}>{tr('desktop.team.retry')}</button>}
          {sources && (
            <section aria-labelledby="team-list-title">
              <h3 id="team-list-title">{tr('desktop.team.connected')} <span className="badge">{sources.length}</span></h3>
              {sources.length === 0 && <p>{tr('desktop.team.empty')}</p>}
              <ul className="team-sources">
                {sources.map((item) => (
                  <li key={item.id}>
                    <h4><bdi>{item.name}</bdi> <span className="badge">{tr('desktop.team.revision', { revision: item.revision })}</span></h4>
                    <span className="team-address" dir="ltr">{item.url}</span>
                    <div className="team-controls" role="group" aria-label={item.name}>
                      <button disabled={!!busy} onClick={() => inspect(() => team.refresh(item.id))}>{tr('desktop.team.check')}</button>
                      {!item.local && <button disabled={!!busy} onClick={() => copy(item)}>{tr('desktop.team.copy')}</button>}
                      <button disabled={!!busy} onClick={() => forget(item)}>{tr('desktop.team.disconnect')}</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="team-guide">
          <h3>{tr('desktop.team.guideTitle')}</h3>
          <ol>
            <li>{tr('desktop.team.exportStep')}</li>
            <li>{tr('desktop.team.hostStep')}</li>
            <li>{tr('desktop.team.updateStep')}</li>
          </ol>
          <p>{tr('desktop.team.privateTip')}</p>
        </aside>
      </div>

      <dialog ref={dialog} className="team-dialog" aria-labelledby="team-review-title"
        onCancel={(event) => { event.preventDefault(); if (!busy) setPreview(null); }}>
        {preview && (
          <>
            <h3 id="team-review-title">{updating ? tr('desktop.team.reviewUpdate') : tr('desktop.team.reviewNew')}</h3>
            <h4><bdi>{preview.name}</bdi></h4>
            <code>{preview.slug}</code>
            <p className="team-address" dir="ltr">{preview.url}</p>
            <p>{updating
              ? tr('desktop.team.updatePrompt', { current: currentRevision, revision: preview.revision })
              : currentRevision != null
                ? tr('desktop.team.connectPrompt', { revision: preview.revision })
                : tr('desktop.team.addPrompt', { revision: preview.revision })}</p>
            <div className="team-controls">
              <button disabled={!!busy} onClick={() => setPreview(null)}>{tr('desktop.team.cancel')}</button>
              <button disabled={!!busy} className="primary" onClick={() => apply(preview)}>{busy || action}</button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
