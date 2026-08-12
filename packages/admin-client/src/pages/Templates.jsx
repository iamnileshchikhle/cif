import { useEffect, useMemo, useState } from 'react';
import { TEMPLATE_CAPABILITIES, TEMPLATE_PROVIDER_TYPES } from 'cif/template-capabilities';
import { extractVariableNumbers } from 'cif/template-validation';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

const EMPTY_FORM = { providerType: 'whatsapp', name: '', category: '', subject: '' };

function StatusPill({ status, capabilities }) {
  if (status === 'approved' || status === 'active') return <span className="pill success">{capabilities.requiresApproval ? 'Approved' : 'Active'}</span>;
  if (status === 'pending') return <span className="pill warning">Pending review</span>;
  if (status === 'rejected') return <span className="pill critical">Rejected</span>;
  return <span className="pill neutral">Draft</span>;
}

function renderPreview(body, exampleValues = []) {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, n) => exampleValues[Number(n) - 1] || 'Sample');
}

export function Templates() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [templates, setTemplates] = useState(null);
  const [credentials, setCredentials] = useState([]);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('All');
  const [selectedId, setSelectedId] = useState(null);
  const [draftBody, setDraftBody] = useState('');
  const [draftExampleValues, setDraftExampleValues] = useState([]);
  const [savingDetail, setSavingDetail] = useState(false);
  const [submitCredentialId, setSubmitCredentialId] = useState('');
  const [actionPending, setActionPending] = useState(false);

  function load() {
    api
      .get('/templates')
      .then((data) => {
        setTemplates(data);
        if (!selectedId && data.length > 0) setSelectedId(data[0]._id);
      })
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);
  useEffect(() => {
    api.get('/credentials').then(setCredentials).catch(() => {});
  }, []);

  const selected = useMemo(() => (templates ?? []).find((t) => t._id === selectedId) ?? null, [templates, selectedId]);
  const selectedCapabilities = selected ? TEMPLATE_CAPABILITIES[selected.providerType] : null;
  const formCapabilities = TEMPLATE_CAPABILITIES[form.providerType];

  useEffect(() => {
    setDraftBody(selected?.body ?? '');
    setDraftExampleValues(selected?.exampleValues ?? []);
    setSubmitCredentialId('');
  }, [selected]);

  const bodyVariables = useMemo(() => extractVariableNumbers(draftBody), [draftBody]);
  const missingExampleValues = bodyVariables.some((n) => !draftExampleValues[n - 1]);

  function updateExampleValue(index, value) {
    setDraftExampleValues((previous) => {
      const next = [...previous];
      next[index] = value;
      return next;
    });
  }

  const isCreateFormValid =
    form.name.trim().length > 0 &&
    (!formCapabilities.fields.includes('category') || form.category !== '') &&
    (!formCapabilities.fields.includes('subject') || form.subject.trim().length > 0);

  const eligibleCredentials = useMemo(
    () => credentials.filter((c) => c.providerType === selected?.providerType && c.wabaId),
    [credentials, selected]
  );

  const visible = (templates ?? []).filter((template) => {
    const matchesProvider = providerFilter === 'All' || template.providerType === providerFilter;
    const matchesSearch = template.name.toLowerCase().includes(search.toLowerCase());
    return matchesProvider && matchesSearch;
  });

  async function handleCreate(event) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const payload = { providerType: form.providerType, name: form.name };
      if (formCapabilities.fields.includes('category')) payload.category = form.category;
      if (formCapabilities.fields.includes('subject')) payload.subject = form.subject;

      const created = await api.post('/templates', payload);
      setForm({ ...EMPTY_FORM, providerType: form.providerType });
      setSelectedId(created._id);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id) {
    setError(null);
    try {
      await api.del(`/templates/${id}`);
      if (selectedId === id) setSelectedId(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveDetail() {
    if (!selected) return;
    setError(null);
    setSavingDetail(true);
    try {
      await api.patch(`/templates/${selected._id}`, { body: draftBody, exampleValues: draftExampleValues });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingDetail(false);
    }
  }

  async function handleSetStatus(status) {
    if (!selected) return;
    setError(null);
    setActionPending(true);
    try {
      await api.patch(`/templates/${selected._id}`, { status });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionPending(false);
    }
  }

  async function handleSubmitForApproval() {
    if (!selected || !submitCredentialId) return;
    setError(null);
    setActionPending(true);
    try {
      await api.post(`/templates/${selected._id}/submit`, { credentialId: submitCredentialId });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionPending(false);
    }
  }

  async function handleRefreshStatus() {
    if (!selected) return;
    setError(null);
    setActionPending(true);
    try {
      await api.post(`/templates/${selected._id}/refresh-status`);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionPending(false);
    }
  }

  return (
    <div>
      <h2>Templates</h2>
      {error && <p className="form-error">{error}</p>}

      <div className="two-col">
        <div>
          <div className="toolbar">
            <input className="search-box" type="text" placeholder="Search templates…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="button" className={`chip${providerFilter === 'All' ? ' active' : ''}`} onClick={() => setProviderFilter('All')}>
              All
            </button>
            {TEMPLATE_PROVIDER_TYPES.map((type) => (
              <button key={type} type="button" className={`chip${providerFilter === type ? ' active' : ''}`} onClick={() => setProviderFilter(type)}>
                {TEMPLATE_CAPABILITIES[type].label}
              </button>
            ))}
          </div>

          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th>Provider</th>
                <th>Status</th>
                <th>Updated</th>
                {isAdmin && <th></th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((template) => (
                <tr key={template._id} className={template._id === selectedId ? 'row-selected' : ''} onClick={() => setSelectedId(template._id)}>
                  <td className="mono">{template.name}</td>
                  <td>{TEMPLATE_CAPABILITIES[template.providerType]?.label ?? template.providerType}</td>
                  <td>
                    <StatusPill status={template.status} capabilities={TEMPLATE_CAPABILITIES[template.providerType]} />
                  </td>
                  <td className="mono">{new Date(template.updatedAt).toLocaleDateString()}</td>
                  {isAdmin && (
                    <td>
                      <button
                        type="button"
                        className="btn link danger"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleDelete(template._id);
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>

          {isAdmin && (
            <form className="inline-form" onSubmit={handleCreate}>
              <select value={form.providerType} onChange={(e) => setForm({ ...EMPTY_FORM, providerType: e.target.value })}>
                {TEMPLATE_PROVIDER_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {TEMPLATE_CAPABILITIES[type].label}
                  </option>
                ))}
              </select>
              <input type="text" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              {formCapabilities.fields.includes('category') && (
                <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} required>
                  <option value="">Category…</option>
                  {formCapabilities.categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
              {formCapabilities.fields.includes('subject') && (
                <input type="text" placeholder="Subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required />
              )}
              <button type="submit" className="btn primary" disabled={submitting || !isCreateFormValid}>
                + New template
              </button>
            </form>
          )}
        </div>

        <div>
          {selected ? (
            <>
              {selectedCapabilities.fields.includes('subject') && (
                <div className="field">
                  <label>Subject</label>
                  <div className="box">{selected.subject}</div>
                </div>
              )}

              <div className="field">
                <label>Body{selectedCapabilities.bodyMaxLength ? ` (max ${selectedCapabilities.bodyMaxLength} chars)` : ''}</label>
                {isAdmin ? (
                  <textarea className="box mono" rows={4} value={draftBody} onChange={(e) => setDraftBody(e.target.value)} />
                ) : (
                  <div className="box mono">{selected.body}</div>
                )}
              </div>

              {bodyVariables.length > 0 && (
                <div className="field">
                  <label>Example values{selectedCapabilities.requiresApproval ? ' (required by Meta before submission)' : ''}</label>
                  {isAdmin ? (
                    <div className="inline-form" style={{ marginTop: 0 }}>
                      {bodyVariables.map((n) => (
                        <input
                          key={n}
                          type="text"
                          placeholder={`{{${n}}}`}
                          value={draftExampleValues[n - 1] ?? ''}
                          onChange={(e) => updateExampleValue(n - 1, e.target.value)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="box mono">{bodyVariables.map((n) => draftExampleValues[n - 1] || `{{${n}}}`).join(', ')}</div>
                  )}
                </div>
              )}

              <div className="field">
                <label>Preview</label>
              </div>
              <div className="bubble">
                {renderPreview(draftBody || selected.body, draftExampleValues)}
                <div className="bubble-meta">
                  {selected.name} · {TEMPLATE_CAPABILITIES[selected.providerType].label}
                </div>
              </div>

              {selected.rejectedReason && <p className="form-error">Rejected by Meta: {selected.rejectedReason}</p>}

              {isAdmin && (
                <div className="detail-actions">
                  <button type="button" className="btn primary" onClick={handleSaveDetail} disabled={savingDetail}>
                    Save body
                  </button>

                  {selectedCapabilities.requiresApproval ? (
                    <>
                      {!selected.metaTemplateId ? (
                        <>
                          <select value={submitCredentialId} onChange={(e) => setSubmitCredentialId(e.target.value)}>
                            <option value="">Submit under…</option>
                            {eligibleCredentials.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn"
                            onClick={handleSubmitForApproval}
                            disabled={actionPending || !submitCredentialId || missingExampleValues}
                            title={missingExampleValues ? 'Fill in every example value above before submitting' : undefined}
                          >
                            Submit for approval
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn" onClick={handleRefreshStatus} disabled={actionPending}>
                          Refresh status
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {selected.status !== 'active' && (
                        <button type="button" className="btn" onClick={() => handleSetStatus('active')} disabled={actionPending}>
                          Mark active
                        </button>
                      )}
                      {selected.status !== 'draft' && (
                        <button type="button" className="btn" onClick={() => handleSetStatus('draft')} disabled={actionPending}>
                          Mark draft
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}

              {selectedCapabilities.requiresApproval && eligibleCredentials.length === 0 && !selected.metaTemplateId && isAdmin && (
                <p className="muted">No WhatsApp credential has a WABA ID configured yet — add one on the Credentials screen to submit this template.</p>
              )}
            </>
          ) : (
            <p className="muted">Select a template to preview it.</p>
          )}
        </div>
      </div>
    </div>
  );
}
