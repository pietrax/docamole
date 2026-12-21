import { useEffect, useState, type RefObject } from 'react';
import type { DesktopUpdates, UpdateStatus } from '../desktop';
import { useI18n } from '../i18n';

interface Props {
  updates: DesktopUpdates;
  dialog: RefObject<HTMLDialogElement | null>;
  busy: boolean;
  dirty: boolean;
}

export function Updates(props: Props) {
  const { updates } = props;
  const [status, setStatus] = useState<UpdateStatus>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    // Listen first so the startup check cannot race the initial snapshot.
    let initial = true;
    const unsubscribe = updates.onChange((next) => {
      initial = false;
      setFailed(false);
      setStatus(next);
    });
    updates.status().then(
      (next) => { if (initial) setStatus(next); },
      () => { if (initial) setFailed(true); },
    );
    return () => { initial = false; unsubscribe(); };
  }, [updates]);

  async function run(action: () => Promise<UpdateStatus | void>) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const next = await action();
      if (next) setStatus(next);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return <UpdatePanel {...props} status={status} failed={failed} pending={pending} run={run} />;
}

interface PanelProps extends Props {
  status?: UpdateStatus;
  failed: boolean;
  pending: boolean;
  run: (action: () => Promise<UpdateStatus | void>) => void;
}

export function UpdatePanel({ updates, dialog, busy, dirty, status, failed, pending, run }: PanelProps) {
  const { t: tr } = useI18n();
  const [dismissed, setDismissed] = useState('');
  const { phase, available, percent, error } = status ?? {};
  const message = phase && phase !== 'idle'
    ? tr('desktop.updates.' + (phase === 'error' ? 'errors.' + (error ?? 'check') : phase),
      { version: available ?? '' })
    : '';
  const notice = phase === 'available' || phase === 'ready' || phase === 'downloading' ||
    (phase === 'error' && error && error !== 'check');
  const noticeKey = [phase, available, error].join('/');
  const working = pending || phase === 'checking' || phase === 'downloading';
  const install = phase === 'ready';

  function restart() {
    if (!install || busy || (dirty && !window.confirm(tr('desktop.updates.discard')))) return;
    run(updates.restart);
  }

  return (
    <>
      {notice && dismissed !== noticeKey && <div className="update-notice">
        <strong role="status">{message}</strong>
        {phase === 'downloading' && percent !== undefined && <span>{percent}%</span>}
        <button className="files-action" aria-haspopup="dialog" aria-controls="app-updates"
          onClick={() => dialog.current?.showModal()}>{tr('desktop.updates.details')} →</button>
        <button className="files-remove" aria-label={tr('desktop.updates.dismiss')}
          onClick={() => setDismissed(noticeKey)}>×</button>
      </div>}
      <dialog id="app-updates" className="update-dialog" ref={dialog} aria-labelledby="updates-title">
        <h2 id="updates-title">{tr('desktop.updates.title')}</h2>
        {status && <p className="hint">{tr('desktop.updates.installed', { version: status.current })}</p>}
        {message && <p role="status" className={phase === 'error' ? 'error' : 'update-state'}>{message}</p>}
        {phase === 'downloading' && <div className="update-progress">
          <progress aria-label={message} max="100" value={percent} />
          {percent !== undefined && <span>{percent}%</span>}
        </div>}
        {(phase === 'available' || install || phase === 'downloading') && <>
          <p className="hint">{tr('desktop.updates.' + status?.platform)}</p>
          {error === 'mcp'
            ? <p className="error" role="alert">{tr('desktop.updates.errors.mcp')}</p>
            : <p className="hint">{tr('desktop.updates.mcp')}</p>}
        </>}
        {status && phase !== 'unsupported' && <label className="check">
          <input type="checkbox" checked={status.automatic} disabled={working}
            onChange={(e) => {
              const enabled = e.currentTarget.checked;
              run(() => updates.setAutomatic(enabled));
            }} />
          {tr('desktop.updates.automatic')}
        </label>}
        {install && busy && <p role="status" className="hint">{tr('desktop.updates.busy')}</p>}
        {failed && <p role="alert" className="error">{tr('desktop.updates.failed')}</p>}
        <div className="actions">
          <button onClick={() => dialog.current?.close()}>{tr('desktop.updates.close')}</button>
          {phase === 'error' && (error === 'location' || error === 'install') &&
            <button disabled={working} onClick={() => run(updates.openRelease)}>{tr('desktop.updates.release')}</button>}
          {phase === 'available' ? (
            <button className="primary" disabled={working} onClick={() => run(updates.download)}>
              {tr('desktop.updates.download')}
            </button>
          ) : install ? (
            <button className="primary" disabled={working || busy} onClick={restart}>
              {tr('desktop.updates.restart')}
            </button>
          ) : phase !== 'unsupported' && phase !== 'downloading' && (
            <button className="primary" disabled={working} onClick={() => run(updates.check)}>
              {tr('desktop.updates.check')}
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
