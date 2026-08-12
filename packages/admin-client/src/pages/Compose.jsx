import { useEffect, useMemo, useState } from 'react';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { TEMPLATE_CAPABILITIES } from 'cif/template-capabilities';
import { extractVariableNumbers } from 'cif/template-validation';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

function fieldLabel(field) {
  const labels = {
    text: 'Message',
    subject: 'Subject',
    link: 'Media URL',
    caption: 'Caption (optional)',
    filename: 'Filename (optional)',
    templateName: 'Template',
    templateLanguage: 'Language'
  };
  return labels[field] ?? field;
}

export function Compose() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [credentials, setCredentials] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [credentialId, setCredentialId] = useState('');
  const [messageType, setMessageType] = useState('text');
  const [form, setForm] = useState({ to: '' });
  const [templateVariables, setTemplateVariables] = useState([]);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api.get('/credentials').then(setCredentials).catch((err) => setError(err.message));
    api.get('/templates').then(setTemplates).catch(() => {});
  }, []);

  const credential = useMemo(() => credentials.find((c) => c.id === credentialId) ?? null, [credentials, credentialId]);
  const capabilities = credential ? MESSAGE_CAPABILITIES[credential.providerType] : null;
  const availableTypes = capabilities ? Object.keys(capabilities.messageTypes) : [];
  const activeType = capabilities?.messageTypes[messageType] ?? null;

  // Reset the type when switching to a credential that doesn't support it.
  useEffect(() => {
    if (capabilities && !capabilities.messageTypes[messageType]) {
      setMessageType(Object.keys(capabilities.messageTypes)[0]);
    }
  }, [capabilities, messageType]);

  // Sendable templates for this provider. What counts as "ready" differs:
  // WhatsApp needs Meta's approval, while the others are simply marked active
  // — filtering everything on 'approved' would show none for those.
  const usableTemplates = useMemo(() => {
    if (!credential) return [];
    const requiresApproval = TEMPLATE_CAPABILITIES[credential.providerType]?.requiresApproval;
    const readyStatus = requiresApproval ? 'approved' : 'active';
    return templates.filter((t) => t.providerType === credential.providerType && t.status === readyStatus);
  }, [templates, credential]);

  const selectedTemplate = useMemo(
    () => usableTemplates.find((t) => t.name === form.templateName) ?? null,
    [usableTemplates, form.templateName]
  );

  const templateSlots = useMemo(
    () => (selectedTemplate ? extractVariableNumbers(selectedTemplate.body) : []),
    [selectedTemplate]
  );

  function updateField(key, value) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  const requiredFields = (activeType?.fields ?? []).filter(
    (field) => !['caption', 'filename', 'templateVariables'].includes(field)
  );
  const isValid =
    Boolean(credentialId) &&
    Boolean(form.to?.trim()) &&
    requiredFields.every((field) => String(form[field] ?? '').trim()) &&
    templateSlots.every((n) => String(templateVariables[n - 1] ?? '').trim());

  async function handleSend(event) {
    event.preventDefault();
    setError(null);
    setResult(null);
    setSending(true);
    try {
      const payload = { credentialId, type: messageType, ...form };
      if (templateSlots.length > 0) payload.templateVariables = templateVariables;

      const sent = await api.post('/messages', payload);
      setResult({ ok: true, message: sent });
      setForm({ to: '' });
      setTemplateVariables([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  if (!isAdmin) {
    return (
      <div>
        <h2>Compose</h2>
        <p className="muted">Only admins can send messages.</p>
      </div>
    );
  }

  return (
    <div>
      <h2>Compose</h2>
      <p className="muted">Send a message through a configured provider. Every send is recorded on the Messages screen.</p>

      {error && <p className="form-error">{error}</p>}
      {result?.ok && (
        <p className="form-success">
          Sent — status <strong>{result.message.status}</strong>
          {result.message.providerMessageId ? ` · ${result.message.providerMessageId}` : ''}
        </p>
      )}

      <div className="two-col">
        <form onSubmit={handleSend}>
          <div className="field">
            <label>Send from</label>
            <select value={credentialId} onChange={(e) => setCredentialId(e.target.value)}>
              <option value="">Choose a credential…</option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ({MESSAGE_CAPABILITIES[c.providerType]?.label ?? c.providerType})
                </option>
              ))}
            </select>
          </div>

          {credentials.length === 0 && (
            <p className="muted">No credentials yet — add one on the Credentials screen before sending.</p>
          )}

          {capabilities && (
            <>
              {availableTypes.length > 1 && (
                <div className="type-tabs">
                  {availableTypes.map((type) => (
                    <button
                      key={type}
                      type="button"
                      className={`chip${type === messageType ? ' active' : ''}`}
                      onClick={() => setMessageType(type)}
                    >
                      {capabilities.messageTypes[type].label}
                    </button>
                  ))}
                </div>
              )}

              <div className="field">
                <label>{capabilities.toLabel}</label>
                <input type="text" placeholder={capabilities.toPlaceholder} value={form.to ?? ''} onChange={(e) => updateField('to', e.target.value)} />
              </div>

              {activeType.fields.map((field) => {
                if (field === 'templateVariables') return null;

                if (field === 'templateName') {
                  return (
                    <div className="field" key={field}>
                      <label>Template</label>
                      <select value={form.templateName ?? ''} onChange={(e) => updateField('templateName', e.target.value)}>
                        <option value="">Choose an approved template…</option>
                        {usableTemplates.map((t) => (
                          <option key={t._id} value={t.name}>
                            {/* Only WhatsApp templates carry a language */}
                            {t.language ? `${t.name} (${t.language})` : t.name}
                          </option>
                        ))}
                      </select>
                      {usableTemplates.length === 0 && (
                        <span className="muted">
                          {TEMPLATE_CAPABILITIES[credential.providerType]?.requiresApproval
                            ? 'No approved templates yet — WhatsApp templates must be approved by Meta first.'
                            : 'No active templates yet — mark one active on the Templates screen.'}
                        </span>
                      )}
                    </div>
                  );
                }

                if (field === 'templateLanguage') {
                  return (
                    <div className="field" key={field}>
                      <label>Language</label>
                      <input
                        type="text"
                        placeholder="en_US"
                        value={form.templateLanguage ?? selectedTemplate?.language ?? ''}
                        onChange={(e) => updateField('templateLanguage', e.target.value)}
                      />
                    </div>
                  );
                }

                if (field === 'text') {
                  return (
                    <div className="field" key={field}>
                      <label>{fieldLabel(field)}</label>
                      <textarea className="box" rows={4} value={form.text ?? ''} onChange={(e) => updateField('text', e.target.value)} />
                    </div>
                  );
                }

                return (
                  <div className="field" key={field}>
                    <label>{fieldLabel(field)}</label>
                    <input type="text" value={form[field] ?? ''} onChange={(e) => updateField(field, e.target.value)} />
                  </div>
                );
              })}

              {templateSlots.length > 0 && (
                <div className="field">
                  <label>Template variables</label>
                  <div className="inline-form" style={{ marginTop: 0 }}>
                    {templateSlots.map((n) => (
                      <input
                        key={n}
                        type="text"
                        placeholder={`{{${n}}}`}
                        value={templateVariables[n - 1] ?? ''}
                        onChange={(e) => {
                          const next = [...templateVariables];
                          next[n - 1] = e.target.value;
                          setTemplateVariables(next);
                        }}
                      />
                    ))}
                  </div>
                </div>
              )}

              <button type="submit" className="btn primary" disabled={sending || !isValid}>
                {sending ? 'Sending…' : 'Send message'}
              </button>
            </>
          )}
        </form>

        <div>
          {capabilities && (
            <>
              <div className="field">
                <label>Preview</label>
              </div>
              <div className="bubble">
                {messageType === 'template' && selectedTemplate
                  ? selectedTemplate.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, n) => templateVariables[Number(n) - 1] || match)
                  : form.text || form.link || 'Nothing to preview yet.'}
                <div className="bubble-meta">
                  {credential ? `${credential.label} · ${capabilities.label}` : ''}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
