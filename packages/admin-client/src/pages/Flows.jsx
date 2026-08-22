import { Fragment, useCallback, useEffect, useState } from 'react';
import { FLOW_TRIGGERS, FLOW_FIELDS, FLOW_OPERATORS, FLOW_ACTIONS } from 'cif/flow-capabilities';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

const TABS = ['Automations', 'What has run'];

const BLANK_FLOW = {
  name: '',
  description: '',
  enabled: false,
  trigger: { type: 'message.inbound', config: { match: 'contains', keywords: [] } },
  providerType: '',
  conditions: [],
  conditionMatch: 'all',
  actions: []
};

export function Flows() {
  const [activeTab, setActiveTab] = useState(TABS[0]);

  return (
    <div>
      <div className="tab-bar">
        {TABS.map((tab) => (
          <button key={tab} type="button" className={tab === activeTab ? 'active' : ''} onClick={() => setActiveTab(tab)}>
            {tab}
          </button>
        ))}
      </div>

      {activeTab === 'Automations' ? <FlowList /> : <Activity />}
    </div>
  );
}

function summarizeTrigger(flow) {
  const definition = FLOW_TRIGGERS[flow.trigger?.type];
  if (!definition) return flow.trigger?.type ?? '—';

  const config = flow.trigger.config ?? {};
  if (flow.trigger.type === 'message.inbound' && config.match && config.match !== 'any') {
    const words = (config.keywords ?? []).join(', ');
    return `${definition.label} ${config.match.replace('_', ' ')} “${words || '…'}”`;
  }
  if (flow.trigger.type === 'message.status') {
    return `${definition.label}: ${(config.statuses ?? []).join(', ')}`;
  }
  return definition.label;
}

function FlowList() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [flows, setFlows] = useState([]);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    api.get('/flows').then(setFlows).catch((err) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  async function toggle(flow) {
    setError(null);
    try {
      await api.patch(`/flows/${flow._id}`, { enabled: !flow.enabled });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(flow) {
    setError(null);
    try {
      await api.del(`/flows/${flow._id}`);
      if (editing?._id === flow._id) setEditing(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (editing) {
    return (
      <Editor
        flow={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          load();
        }}
      />
    );
  }

  return (
    <div>
      <p className="muted">
        When something happens on a connected channel, check a condition, then act — without anyone watching. Automations run
        on messages that arrive, delivery updates, and sends that fail.
      </p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Automation</th>
            <th>When</th>
            <th>Does</th>
            <th>Runs</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {flows.map((flow) => (
            <tr key={flow._id}>
              <td>
                <div>{flow.name}</div>
                {flow.description && <div className="muted">{flow.description}</div>}
              </td>
              <td className="muted">{summarizeTrigger(flow)}</td>
              <td className="muted">
                {flow.actions.length === 0
                  ? 'nothing yet'
                  : flow.actions.map((action) => FLOW_ACTIONS[action.type]?.label ?? action.type).join(', ')}
              </td>
              <td className="mono">{flow.runCount}</td>
              <td>
                {flow.enabled ? <span className="pill success">Live</span> : <span className="pill neutral">Off</span>}
                {flow.lastRunStatus === 'failed' && <span className="pill critical">last run failed</span>}
              </td>
              <td>
                {isAdmin && (
                  <>
                    <button type="button" className="btn link" onClick={() => toggle(flow)}>
                      {flow.enabled ? 'Turn off' : 'Turn on'}
                    </button>
                    <button type="button" className="btn link" onClick={() => setEditing(flow)}>
                      Edit
                    </button>
                    <button type="button" className="btn link danger" onClick={() => remove(flow)}>
                      Delete
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {flows.length === 0 && <p className="muted">Nothing automated yet. Create one to answer common questions without lifting a finger.</p>}

      {isAdmin && (
        <button type="button" className="btn primary" onClick={() => setEditing(structuredClone(BLANK_FLOW))}>
          New automation
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Config fields are rendered from the registry in cif, so a new trigger
 * or action shows up here without this file changing.
 * ------------------------------------------------------------------ */

function ConfigField({ field, value, onChange, templates }) {
  const common = { id: field.key };

  if (field.type === 'textarea') {
    return (
      <label className="field">
        <span>{field.label}</span>
        <textarea {...common} rows={3} value={value ?? ''} onChange={(event) => onChange(event.target.value)} />
        {field.hint && <span className="field-hint">{field.hint}</span>}
      </label>
    );
  }

  if (field.type === 'select') {
    return (
      <label className="field">
        <span>{field.label}</span>
        <select {...common} value={value ?? field.default ?? ''} onChange={(event) => onChange(event.target.value)}>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {field.hint && <span className="field-hint">{field.hint}</span>}
      </label>
    );
  }

  if (field.type === 'multiselect') {
    const selected = value ?? field.default ?? [];
    return (
      <fieldset className="check-group">
        <legend>{field.label}</legend>
        {field.options.map((option) => (
          <label key={option.value} className="check-row">
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              onChange={() =>
                onChange(
                  selected.includes(option.value)
                    ? selected.filter((item) => item !== option.value)
                    : [...selected, option.value]
                )
              }
            />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>
    );
  }

  if (field.type === 'list') {
    // Comma-separated is the shape people already expect for keyword lists,
    // and it survives a round trip through the editor without extra chrome.
    return (
      <label className="field">
        <span>{field.label}</span>
        <input
          {...common}
          type="text"
          value={(value ?? []).join(', ')}
          placeholder="price, cost, how much"
          onChange={(event) =>
            onChange(
              event.target.value
                .split(',')
                .map((item) => item.trim())
                .filter(Boolean)
            )
          }
        />
        {field.hint && <span className="field-hint">{field.hint}</span>}
      </label>
    );
  }

  if (field.type === 'template') {
    return (
      <label className="field">
        <span>{field.label}</span>
        <select {...common} value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
          <option value="">Choose a template…</option>
          {templates.map((template) => (
            <option key={template._id} value={template.name}>
              {template.name}
            </option>
          ))}
        </select>
        {templates.length === 0 && <span className="field-hint">No approved templates yet — create one on the Templates screen.</span>}
      </label>
    );
  }

  return (
    <label className="field">
      <span>{field.label}</span>
      <input {...common} type="text" value={value ?? ''} onChange={(event) => onChange(event.target.value)} />
      {field.hint && <span className="field-hint">{field.hint}</span>}
    </label>
  );
}

function visible(field, config) {
  if (!field.showWhen) return true;
  const current = config[field.showWhen.key] ?? '';
  if (field.showWhen.notEquals !== undefined) return current !== field.showWhen.notEquals;
  if (field.showWhen.equals !== undefined) return current === field.showWhen.equals;
  return true;
}

function Editor({ flow: initial, onClose, onSaved }) {
  const [flow, setFlow] = useState(initial);
  const [templates, setTemplates] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [simulation, setSimulation] = useState(null);
  const [sampleText, setSampleText] = useState('');

  useEffect(() => {
    api
      .get('/templates')
      .then((data) => setTemplates((data.templates ?? data).filter((template) => template.status === 'approved')))
      .catch(() => setTemplates([]));
  }, []);

  const triggerDefinition = FLOW_TRIGGERS[flow.trigger.type];

  function setTriggerConfig(key, value) {
    setFlow({ ...flow, trigger: { ...flow.trigger, config: { ...flow.trigger.config, [key]: value } } });
  }

  function setAction(index, next) {
    const actions = [...flow.actions];
    actions[index] = next;
    setFlow({ ...flow, actions });
  }

  const canSave = flow.name.trim().length > 0 && flow.actions.length > 0;

  async function save() {
    setError(null);
    setSaving(true);
    try {
      if (flow._id) await api.patch(`/flows/${flow._id}`, flow);
      else await api.post('/flows', flow);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function simulate() {
    setError(null);
    setSimulation(null);
    try {
      // Saving first means the dry run tests what's on screen, not a stale copy.
      const saved = flow._id ? await api.patch(`/flows/${flow._id}`, flow) : await api.post('/flows', flow);
      setFlow(saved);
      setSimulation(await api.post(`/flows/${saved._id}/simulate`, { text: sampleText }));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <div className="toolbar">
        <button type="button" className="btn link" onClick={onClose}>
          ← Back to automations
        </button>
      </div>

      {error && <p className="form-error">{error}</p>}

      <div className="two-col">
        <div>
          <h3>What it&apos;s called</h3>
          <div className="stacked-form">
            <label className="field">
              <span>Name</span>
              <input type="text" value={flow.name} placeholder="e.g. Price enquiries" onChange={(e) => setFlow({ ...flow, name: e.target.value })} />
            </label>
            <label className="field">
              <span>Description</span>
              <input type="text" value={flow.description} onChange={(e) => setFlow({ ...flow, description: e.target.value })} />
            </label>
          </div>

          <h3>When this happens</h3>
          <div className="stacked-form">
            <label className="field">
              <span>Trigger</span>
              <select
                value={flow.trigger.type}
                onChange={(e) => setFlow({ ...flow, trigger: { type: e.target.value, config: {} } })}
              >
                {Object.entries(FLOW_TRIGGERS).map(([value, definition]) => (
                  <option key={value} value={value}>
                    {definition.label}
                  </option>
                ))}
              </select>
              <span className="field-hint">{triggerDefinition?.hint}</span>
            </label>

            {(triggerDefinition?.config ?? [])
              .filter((field) => visible(field, flow.trigger.config ?? {}))
              .map((field) => (
                <ConfigField
                  key={field.key}
                  field={field}
                  value={flow.trigger.config?.[field.key]}
                  templates={templates}
                  onChange={(value) => setTriggerConfig(field.key, value)}
                />
              ))}

            <label className="field">
              <span>Only on this channel</span>
              <select value={flow.providerType ?? ''} onChange={(e) => setFlow({ ...flow, providerType: e.target.value || null })}>
                <option value="">Every channel</option>
                {Object.entries(MESSAGE_CAPABILITIES).map(([value, definition]) => (
                  <option key={value} value={value}>
                    {definition.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <h3>And these are true</h3>
          <p className="muted">Optional. With none, the flow runs whenever the trigger matches.</p>

          {flow.conditions.length > 1 && (
            <label className="field">
              <span>Match</span>
              <select value={flow.conditionMatch} onChange={(e) => setFlow({ ...flow, conditionMatch: e.target.value })}>
                <option value="all">all of these</option>
                <option value="any">any of these</option>
              </select>
            </label>
          )}

          {flow.conditions.map((condition, index) => (
            <div key={index} className="condition-row">
              <select
                value={condition.field}
                onChange={(e) => {
                  const conditions = [...flow.conditions];
                  conditions[index] = { ...condition, field: e.target.value };
                  setFlow({ ...flow, conditions });
                }}
              >
                {FLOW_FIELDS.map((field) => (
                  <option key={field.key} value={field.key}>
                    {field.label}
                  </option>
                ))}
              </select>

              <select
                value={condition.operator}
                onChange={(e) => {
                  const conditions = [...flow.conditions];
                  conditions[index] = { ...condition, operator: e.target.value };
                  setFlow({ ...flow, conditions });
                }}
              >
                {Object.entries(FLOW_OPERATORS).map(([value, definition]) => (
                  <option key={value} value={value}>
                    {definition.label}
                  </option>
                ))}
              </select>

              {FLOW_OPERATORS[condition.operator]?.needsValue && (
                <input
                  type="text"
                  value={condition.value}
                  onChange={(e) => {
                    const conditions = [...flow.conditions];
                    conditions[index] = { ...condition, value: e.target.value };
                    setFlow({ ...flow, conditions });
                  }}
                />
              )}

              <button
                type="button"
                className="btn link danger"
                onClick={() => setFlow({ ...flow, conditions: flow.conditions.filter((_, i) => i !== index) })}
              >
                Remove
              </button>
            </div>
          ))}

          <button
            type="button"
            className="btn"
            onClick={() =>
              setFlow({ ...flow, conditions: [...flow.conditions, { field: 'message.text', operator: 'contains', value: '' }] })
            }
          >
            Add a condition
          </button>
        </div>

        <div>
          <h3>Do this</h3>
          {flow.actions.length === 0 && <p className="muted">An automation needs at least one action.</p>}

          {flow.actions.map((action, index) => {
            const definition = FLOW_ACTIONS[action.type];
            return (
              <div key={index} className="action-card">
                <div className="action-head">
                  <select
                    value={action.type}
                    onChange={(e) => setAction(index, { type: e.target.value, config: {} })}
                  >
                    {Object.entries(FLOW_ACTIONS).map(([value, def]) => (
                      <option key={value} value={value}>
                        {def.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn link danger"
                    onClick={() => setFlow({ ...flow, actions: flow.actions.filter((_, i) => i !== index) })}
                  >
                    Remove
                  </button>
                </div>

                <p className="muted">{definition?.hint}</p>

                {(definition?.config ?? []).map((field) => (
                  <ConfigField
                    key={field.key}
                    field={field}
                    value={action.config?.[field.key]}
                    templates={templates}
                    onChange={(value) => setAction(index, { ...action, config: { ...action.config, [field.key]: value } })}
                  />
                ))}
              </div>
            );
          })}

          <button
            type="button"
            className="btn"
            onClick={() => setFlow({ ...flow, actions: [...flow.actions, { type: 'send.text', config: {} }] })}
          >
            Add an action
          </button>

          <h3>Try it</h3>
          <p className="muted">Tries it against a message you type, without sending anything to anyone.</p>

          <div className="inline-form">
            <input
              type="text"
              value={sampleText}
              placeholder="what is the price?"
              onChange={(e) => setSampleText(e.target.value)}
            />
            <button type="button" className="btn" onClick={simulate} disabled={!canSave}>
              Test
            </button>
          </div>

          {simulation && (
            <div className={`simulation ${simulation.outcome}`}>
              <strong>
                {simulation.outcome === 'completed' ? 'It would run.' : simulation.outcome === 'failed' ? 'It ran, with a failure.' : 'It would not run.'}
              </strong>
              {simulation.reason && <p>{simulation.reason}</p>}
              {simulation.steps?.map((step, index) => (
                <div key={index} className="mono">
                  {FLOW_ACTIONS[step.action]?.label ?? step.action}: {step.detail}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="toolbar editor-actions">
        <button type="button" className="btn primary" onClick={save} disabled={!canSave || saving}>
          {saving ? 'Saving…' : 'Save automation'}
        </button>
        <label className="check-row">
          <input type="checkbox" checked={flow.enabled} onChange={(e) => setFlow({ ...flow, enabled: e.target.checked })} />
          <span>Live — run this on real messages</span>
        </label>
      </div>
    </div>
  );
}

function Activity() {
  const [runs, setRuns] = useState([]);
  const [expandedId, setExpandedId] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api
      .get('/flows/runs?limit=50')
      .then((data) => setRuns(data.runs))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <div>
      <p className="muted">
        Every time an automation was considered, including the times it decided not to act. This is where to look when one
        didn&apos;t do what you expected.
      </p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Flow</th>
            <th>Trigger</th>
            <th>Contact</th>
            <th>Outcome</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <Fragment key={run._id}>
              <tr onClick={() => setExpandedId(expandedId === run._id ? null : run._id)}>
                <td>{run.flowId?.name ?? '—'}</td>
                <td className="mono">{run.triggerType}</td>
                <td className="mono">{run.contact || '—'}</td>
                <td>
                  {run.status === 'completed' && <span className="pill success">ran</span>}
                  {run.status === 'failed' && <span className="pill critical">failed</span>}
                  {run.status === 'skipped' && <span className="pill neutral">skipped</span>}
                  {run.simulated && <span className="pill warning">test</span>}
                </td>
                <td className="mono">{new Date(run.createdAt).toLocaleString()}</td>
              </tr>
              {expandedId === run._id && (
                <tr>
                  <td colSpan={5}>
                    <div className="detail-panel">
                      {run.skipReason && <p className="muted">{run.skipReason}</p>}
                      {run.steps.map((step, index) => (
                        <div key={index} className="kv-row">
                          <span className="k">{FLOW_ACTIONS[step.action]?.label ?? step.action}</span>
                          <span className="v">
                            {step.status === 'ok' ? '✓' : step.status === 'skipped' ? '–' : '✗'} {step.detail}
                          </span>
                        </div>
                      ))}
                      <div className="field">
                        <label>Message it saw</label>
                        <div className="box mono">{JSON.stringify(run.context, null, 2)}</div>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>

      {runs.length === 0 && <p className="muted">Nothing yet. Turn an automation on, then send yourself a message to see it here.</p>}
    </div>
  );
}
