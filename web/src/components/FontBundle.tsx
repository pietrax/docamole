import { useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';

interface Props {
  id: string;
  files?: string[];
  readOnly: boolean;
  busy: boolean;
  onReplace(files: File[]): void;
}

export function FontBundle({ id, files, readOnly, busy, onReplace }: Props) {
  const { t: tr } = useI18n();
  const [installed, setInstalled] = useState<string[]>([]);
  const [bundled, setBundled] = useState<string[]>([]);
  const [error, setError] = useState('');
  const hasFiles = Boolean(files?.length);

  useEffect(() => {
    api.fonts().then(setInstalled).catch(() => setInstalled([]));
  }, []);

  useEffect(() => {
    let active = true;
    setError('');
    setBundled([]);
    if (files?.length) {
      api.templateFonts(id).then(
        (families) => { if (active) setBundled(families); },
        (e: Error) => { if (active) setError(e.message); },
      );
    }
    return () => { active = false; };
  }, [id, files]);

  const bundledNames = new Set(bundled.map((name) => name.toLowerCase()));
  const choices = [...bundled, ...installed.filter((name) => !bundledNames.has(name.toLowerCase()))];
  const replace = (next: File[]) => {
    if (!hasFiles || window.confirm(tr(next.length ? 'web.editor.confirmReplaceFonts' : 'web.editor.confirmRemoveFonts'))) {
      onReplace(next);
    }
  };

  return (
    <>
      <datalist id="docamole-fonts">
        {choices.map((name) => <option key={name} value={name} />)}
      </datalist>
      {error && <p className="error" role="alert">{error}</p>}
      {hasFiles && (
        <details className="bundled-fonts">
          <summary>
            {tr('web.editor.bundledFonts')}
            {bundled.map((name) => <span className="badge" key={name}>{name}</span>)}
          </summary>
          <ul className="hint">{files?.map((file) => <li key={file}>{file}</li>)}</ul>
        </details>
      )}
      {!readOnly && (
        <>
          <div className="row">
            <label className="button">
              {tr(hasFiles ? 'web.editor.replaceFonts' : 'web.editor.addFonts')}
              <input
                type="file"
                multiple
                accept=".ttf,.txt"
                className="file-input"
                aria-describedby="font-files-hint"
                disabled={busy}
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  if (picked.length) replace(picked);
                }}
              />
            </label>
            {hasFiles && (
              <button type="button" className="danger" disabled={busy} onClick={() => replace([])}>
                {tr('web.editor.removeFonts')}
              </button>
            )}
          </div>
          <p className="hint" id="font-files-hint">{tr('web.editor.fontFilesHint')}</p>
        </>
      )}
    </>
  );
}
