import { useEffect, useRef, useState } from 'react';
import { api, type RenderBody, type TemplateSummary } from '../api';
import { useI18n } from '../i18n';
import { matchesRef, override, type OptionMode } from '../preferences';
import { saveBlob, useDebouncedEffect, useObjectUrl } from '../util';

interface ConvertProps {
  active: boolean;
  onActivity?: (activity: { busy: boolean; draft: boolean }) => void;
}

export function ConvertPage({ active, onActivity }: ConvertProps) {
  const { t: tr } = useI18n();
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [choice, setChoice] = useState<string | null>(null);
  const [defaultRef, setDefaultRef] = useState('');
  const previousDefault = useRef('');
  const [offline, setOffline] = useState(true);
  const [offlineRequired, setOfflineRequired] = useState(false);
  const [ready, setReady] = useState(false);
  const selected = templates.find((t) => matchesRef(t, choice ?? defaultRef));
  const templateRef = selected && `${selected.id}@${selected.revision}`;
  const [markdown, setMarkdown] = useState('');
  const [filename, setFilename] = useState('document.md');
  const [toc, setToc] = useState<OptionMode>('auto');
  const [cover, setCover] = useState<OptionMode>('auto');
  const [previewUrl, setPreview] = useObjectUrl();
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(0);
  const draft = markdown.length > 0;
  useEffect(() => {
    onActivity?.({ busy: busy || pending > 0, draft });
  }, [onActivity, busy, pending, draft]);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!active) {
      setReady(false);
      return;
    }
    let cancelled = false;
    Promise.all([api.listTemplates(), api.preferences()])
      .then(([list, prefs]) => {
        if (cancelled) return;
        setTemplates(list);
        const changed = previousDefault.current !== prefs.defaultTemplate;
        previousDefault.current = prefs.defaultTemplate;
        setChoice((cur) => !changed && cur && list.some((t) => t.id === cur) ? cur : null);
        setDefaultRef(prefs.defaultTemplate);
        setOfflineRequired(prefs.offlineRequired);
        setReady(true);
        setError(null);
      })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [active]);

  const body = (format: 'pdf' | 'docx'): RenderBody => ({
    markdown,
    filename,
    template: templateRef,
    format,
    offline: offlineRequired || offline,
    toc: override(toc),
    cover: override(cover),
  });

  useDebouncedEffect(
    () => {
      if (!active || !ready || !markdown.trim() || !templateRef) {
        setPreview(null);
        setWarnings([]);
        setBusy(false);
        return;
      }
      let cancelled = false;
      setBusy(true);
      api
        .render(body('pdf'))
        .then((r) => {
          if (cancelled) return;
          setPreview(r.blob);
          setWarnings(r.warnings);
          setError(null);
        })
        .catch((e: Error) => {
          if (!cancelled) {
            setPreview(null);
            setWarnings([]);
            setError(e.message);
          }
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
      return () => {
        cancelled = true;
      };
    },
    [active, ready, markdown, filename, templateRef, toc, cover, offlineRequired, offline],
    600,
  );

  async function loadFile(file: File) {
    setPending((n) => n + 1);
    try {
      setFilename(file.name);
      setMarkdown(await file.text());
    } finally {
      setPending((n) => n - 1);
    }
  }

  async function download(format: 'pdf' | 'docx') {
    setPending((n) => n + 1);
    try {
      const r = await api.render(body(format));
      saveBlob(r.blob, r.filename);
      setWarnings(r.warnings);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending((n) => n - 1);
    }
  }

  return (
    <div className="split">
      <section className="panel convert">
        <h2><label htmlFor="markdown">{tr('web.convert.document')}</label></h2>
        <div
          className={`dropzone${dragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files[0];
            if (file) void loadFile(file);
          }}
        >
          <p>
            {tr('web.convert.dropHint')}{' '}
            <label className="link">
              {tr('web.convert.choose')}
              <input
                type="file"
                accept=".md,.markdown,text/markdown"
                className="file-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void loadFile(file);
                }}
              />
            </label>
          </p>
          <textarea id="markdown" value={markdown} onChange={(e) => setMarkdown(e.target.value)} placeholder={tr('web.convert.pastePlaceholder')} rows={6} />
          <p className="hint">{tr('web.convert.relativeImagesHint')}</p>
        </div>

        <h2>{tr('web.convert.template')}</h2>
        {ready && !selected && <p className="error">{tr('web.convert.defaultUnavailable', { ref: defaultRef })}</p>}
        <div className="thumbs">
          {templates.map((t) => (
            <button key={t.id} className={`thumb${t.id === selected?.id ? ' selected' : ''}`} aria-pressed={t.id === selected?.id} onClick={() => setChoice(t.id)}>
              <img src={api.thumbnailUrl(t.id, String(t.revision))} alt="" loading="lazy" />
              <span>{t.name} · r{t.revision}</span>
            </button>
          ))}
        </div>

        <h2>{tr('web.convert.options')}</h2>
        <label className="check">
          <input type="checkbox" checked={offlineRequired || offline} disabled={offlineRequired}
            onChange={(e) => setOffline(e.target.checked)} /> {tr('web.convert.offline')}
        </label>
        <p className="hint">{tr(offlineRequired || offline ? 'web.convert.offlineHint' : 'web.convert.onlineHint')}</p>
        <div className="row">
          <label className="field">
            <span className="label">{tr('web.convert.includeToc')}</span>
            <select value={toc} onChange={(e) => setToc(e.target.value as OptionMode)}>
              <option value="auto">{tr('web.convert.coverAuto')}</option>
              <option value="on">{tr('web.convert.coverOn')}</option>
              <option value="off">{tr('web.convert.coverOff')}</option>
            </select>
          </label>
          <label className="field">
            <span className="label">{tr('web.convert.cover')}</span>
            <select value={cover} onChange={(e) => setCover(e.target.value as OptionMode)}>
              <option value="auto">{tr('web.convert.coverAuto')}</option>
              <option value="on">{tr('web.convert.coverOn')}</option>
              <option value="off">{tr('web.convert.coverOff')}</option>
            </select>
          </label>
        </div>

        <div className="actions">
          <button className="primary" disabled={!ready || !templateRef || !markdown.trim()} onClick={() => void download('pdf')}>
            {tr('web.convert.downloadPdf')}
          </button>
          <button className="primary" disabled={!ready || !templateRef || !markdown.trim()} onClick={() => void download('docx')}>
            {tr('web.convert.downloadDocx')}
          </button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {warnings.map((w) => (
          <p key={w} className="warning">
            ⚠ {w}
          </p>
        ))}
      </section>

      <section className="preview">
        <div className="preview-bar">
          <h2>{tr('web.convert.previewTitle')}</h2>
          {busy && <span className="busy" role="status">{tr('web.convert.updatingPreview')}</span>}
        </div>
        {previewUrl ? (
          <iframe title={tr('web.convert.previewTitle')} src={previewUrl} />
        ) : (
          <div className="empty">
            <img src="/docamole.png" width="120" height="120" alt="" />
            <p>{tr('web.convert.previewEmpty')}</p>
          </div>
        )}
      </section>
    </div>
  );
}
