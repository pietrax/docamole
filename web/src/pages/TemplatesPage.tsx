import { useCallback, useEffect, useRef, useState } from 'react';
import { slugify, uniqueSlug } from '../../../src/core/slug.js';
import { api, type TemplateSummary } from '../api';
import { useI18n } from '../i18n';
import { matchesRef } from '../preferences';
import { TemplateEditor } from './TemplateEditor';

export function TemplatesPage() {
  const { t: tr } = useI18n();
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [editing, setEditing] = useState<TemplateSummary | null>(null);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(() => String(Date.now()));
  const importRef = useRef<HTMLInputElement>(null);
  const updateRef = useRef<HTMLInputElement>(null);
  const [defaultRef, setDefaultRef] = useState('');

  const reload = useCallback(async () => {
    try {
      const [list, prefs] = await Promise.all([api.listTemplates(), api.preferences()]);
      setTemplates(list);
      setDefaultRef(prefs.defaultTemplate);
      setVersion(String(Date.now()));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const taken = templates.map((t) => t.slug);

  async function act(fn: () => Promise<void>) {
    try {
      setError(null);
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const create = () =>
    act(async () => {
      const name = newName.trim();
      if (!name) return;
      const created = await api.createTemplate(uniqueSlug(slugify(name), taken), name);
      setNewName('');
      await reload();
      setEditing(created);
    });

  const duplicate = (t: TemplateSummary) =>
    act(async () => {
      const name = window.prompt(tr('web.catalog.copyPrompt'), tr('web.catalog.copyDefaultName', { name: t.name }));
      if (!name) return;
      const copy = await api.duplicateTemplate(t.id, uniqueSlug(slugify(name), taken), name);
      await reload();
      setEditing(copy);
    });

  const remove = (t: TemplateSummary) =>
    act(async () => {
      if (!window.confirm(tr('web.catalog.deleteConfirm', { name: t.name }))) return;
      await api.deleteTemplate(t.id);
      await reload();
    });

  const importZip = (file: File, update = false) =>
    act(async () => {
      if (update && !window.confirm(tr('web.catalog.confirmUpdate', { file: file.name }))) return;
      const imported = await api.importTemplate(file, update);
      await reload();
      setEditing(imported);
    });

  if (editing) {
    return (
      <>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <TemplateEditor
          key={editing.id}
          initial={editing}
          onClose={() => {
            setEditing(null);
            setError(null);
            void reload();
          }}
          onDuplicate={() => void duplicate(editing)}
        />
      </>
    );
  }

  return (
    <div className="catalog">
      <div className="catalog-bar">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input aria-label={tr('web.catalog.newPlaceholder')} placeholder={tr('web.catalog.newPlaceholder')} value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button className="primary" type="submit" disabled={!newName.trim()}>
            {tr('web.catalog.create')}
          </button>
        </form>
        <button onClick={() => importRef.current?.click()}>{tr('web.catalog.import')}</button>
        <button onClick={() => updateRef.current?.click()}>{tr('web.catalog.update')}</button>
        <input ref={updateRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void importZip(file, true);
          e.target.value = '';
        }} />
        <input
          ref={importRef}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importZip(file);
            e.target.value = '';
          }}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <div className="cards">
        {templates.map((t) => (
          <article key={t.id} className="card">
            <img src={api.thumbnailUrl(t.id, version)} alt="" loading="lazy" onClick={() => setEditing(t)} />
            <div className="card-body">
              <h3>
                {t.name} {t.builtin && <span className="badge">{tr('web.catalog.builtin')}</span>}
              </h3>
              <p className="hint">
                {t.slug}@{t.revision} · {t.id}
              </p>
              {t.description && <p>{t.description}</p>}
              <div className="actions">
                {matchesRef(t, defaultRef) ? <span className="badge">{tr('web.catalog.default')}</span> :
                  <button onClick={() => void act(async () => { await api.setDefault(t.id); await reload(); })}>
                    {tr('web.catalog.makeDefault')}
                  </button>}
                <button onClick={() => setEditing(t)}>{t.builtin ? tr('web.catalog.open') : tr('web.catalog.edit')}</button>
                <button onClick={() => void duplicate(t)}>{tr('web.catalog.duplicate')}</button>
                <a className="button" href={api.exportUrl(t.id)} download>
                  {tr('web.catalog.export')}
                </a>
                {!t.builtin && (
                  <button className="danger" onClick={() => void remove(t)}>
                    {tr('web.catalog.delete')}
                  </button>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
