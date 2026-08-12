import { useEffect, useState } from 'react';
import { TEMPLATE_PROVIDER_TYPES, TEMPLATE_CAPABILITIES } from 'cif/template-capabilities';
import { PROVIDER_CREDENTIAL_FIELDS } from 'cif/provider-credential-fields';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';

export function Providers() {
  const [credentials, setCredentials] = useState([]);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.get('/credentials').then(setCredentials).catch((err) => setError(err.message));
    api
      .get('/billing')
      .then((billing) => setPlan(billing.plan))
      .catch(() => {});
  }, []);

  return (
    <div>
      <h2>Providers</h2>
      <p className="muted">The channels CIF can send through, and whether your plan and credentials have them ready.</p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Provider</th>
            <th>On your plan</th>
            <th>Credentials</th>
            <th>Required fields</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {TEMPLATE_PROVIDER_TYPES.map((type) => {
            const included = plan ? plan.allowedProviderTypes.includes(type) : false;
            const configured = credentials.filter((c) => c.providerType === type);
            const verified = configured.filter((c) => c.lastTestStatus === 'verified').length;
            const required = PROVIDER_CREDENTIAL_FIELDS[type].fields.filter((f) => f.required).map((f) => f.label);

            return (
              <tr key={type}>
                <td>{TEMPLATE_CAPABILITIES[type].label}</td>
                <td>{included ? <span className="pill success">Included</span> : <span className="pill neutral">Not on plan</span>}</td>
                <td className="mono">{configured.length}</td>
                <td className="muted">{required.join(', ')}</td>
                <td>
                  {!included ? (
                    <Link to="/settings">Upgrade plan</Link>
                  ) : configured.length === 0 ? (
                    <Link to="/credentials">Add credential</Link>
                  ) : verified > 0 ? (
                    <span className="pill success">Ready</span>
                  ) : (
                    <span className="pill warning">Untested</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="muted">
        All four channels are implemented in the framework. Whether one is usable depends on your plan including it and a working
        credential existing for it.
      </p>
    </div>
  );
}
