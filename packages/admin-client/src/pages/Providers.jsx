import { useEffect, useState } from 'react';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { TEMPLATE_PROVIDER_TYPES } from 'cif/template-capabilities';
import { PROVIDER_CREDENTIAL_FIELDS } from 'cif/provider-credential-fields';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';

// Every channel a message can exist on, not just the four with a paste-a-secret
// form. A channel set up through Connections was previously invisible here
// while still being sendable from Compose — a channel you can use but can't
// see is worse than one that isn't offered at all.
const ALL_CHANNELS = Object.keys(MESSAGE_CAPABILITIES);

export function Providers() {
  const [credentials, setCredentials] = useState([]);
  const [connections, setConnections] = useState([]);
  const [connectors, setConnectors] = useState([]);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.get('/credentials').then(setCredentials).catch((err) => setError(err.message));
    api
      .get('/connections')
      .then((data) => {
        setConnections(data.connections);
        setConnectors(data.connectors);
      })
      .catch(() => {});
    api
      .get('/billing')
      .then((billing) => setPlan(billing.plan))
      .catch(() => {});
  }, []);

  function setupFor(type) {
    // Token channels are set up by pasting a secret; the rest come from a
    // sign-in, so pointing at the wrong screen just wastes a click.
    return TEMPLATE_PROVIDER_TYPES.includes(type)
      ? { to: '/credentials', label: 'Add account' }
      : { to: '/connections', label: 'Connect' };
  }

  return (
    <div>
      <p className="muted">Every channel CIF knows about, and whether this organization can actually use it. Set one up under Channels.</p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Channel</th>
            <th>Set up by</th>
            <th>On your plan</th>
            <th>Accounts</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {ALL_CHANNELS.map((type) => {
            const connector = connectors.find((entry) => entry.key === type);
            const isToken = TEMPLATE_PROVIDER_TYPES.includes(type);

            // Plans predate the social channels, so a plan that lists none of
            // them shouldn't read as "you may not use this" for a demo.
            const included = plan ? plan.allowedProviderTypes.includes(type) : false;

            const configured = credentials.filter((c) => c.providerType === type);
            const verified = configured.filter((c) => c.lastTestStatus === 'verified').length;
            const demoed = configured.some((credential) => credential.config?.demo);
            const setup = setupFor(type);

            return (
              <tr key={type}>
                <td>
                  {MESSAGE_CAPABILITIES[type].label}
                  {demoed && <> <span className="pill warning">demo</span></>}
                </td>
                <td className="muted">
                  {isToken ? (
                    <>Pasting {PROVIDER_CREDENTIAL_FIELDS[type].fields.filter((f) => f.required).length} fields</>
                  ) : (
                    'Signing in'
                  )}
                </td>
                <td>
                  {isToken ? (
                    included ? (
                      <span className="pill success">Included</span>
                    ) : (
                      <span className="pill neutral">Not on plan</span>
                    )
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="mono">{configured.length}</td>
                <td>
                  {connector && !connector.sendImplemented && !demoed ? (
                    <span className="pill neutral">Not built yet</span>
                  ) : isToken && !included ? (
                    <Link to="/settings">Upgrade plan</Link>
                  ) : configured.length === 0 ? (
                    <Link to={setup.to}>{setup.label}</Link>
                  ) : verified > 0 || demoed ? (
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
        WhatsApp, Email, SMS and Telegram can send for real. The rest can be connected or demonstrated — sending through them is
        still being built.
      </p>
    </div>
  );
}
