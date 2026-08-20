import { EmailProvider } from 'cif';
import { Setting } from '../models/Setting.js';
import { Credential } from '../models/Credential.js';
import { Provider } from '../models/Provider.js';
import { buildProviderOptions } from './providerOptions.js';

// Alerts go out over the organization's own configured email credential —
// there is no platform-level mail account — and are always fire-and-forget: a
// failing alert must never turn the problem it is reporting into a second one.

// One alert per subject per window. Without this, an endpoint that is down
// while a hundred events queue up would send a hundred emails about the same
// outage, which is how people learn to filter alerts into the bin.
const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const lastAlertAt = new Map();

// Process-local on purpose. This suppresses noise, it doesn't guarantee
// delivery counts, so losing it on restart costs at most one extra email —
// not worth a collection and a round trip per alert to avoid.
export function resetAlertThrottle() {
  lastAlertAt.clear();
}

function throttled(key) {
  const previous = lastAlertAt.get(key);
  if (previous && Date.now() - previous < ALERT_COOLDOWN_MS) return true;
  lastAlertAt.set(key, Date.now());
  return false;
}

async function sendOrgAlert({ organizationId, preferenceKey, subject, lines }) {
  const setting = await Setting.findOne({ organizationId, group: 'notifications' });
  const preferences = setting?.value ?? {};

  if (!preferences[preferenceKey] || !preferences.alertEmail) return false;

  // Resolve the email providers first: populate+match would still return a
  // non-email credential with a null providerId, since findOne matches before
  // populating.
  const emailProviders = await Provider.find({ organizationId, type: 'email' }).select('_id');
  if (emailProviders.length === 0) return false;

  const emailCredential = await Credential.findOne({
    organizationId,
    providerId: { $in: emailProviders.map((provider) => provider._id) }
  });
  if (!emailCredential) return false;

  const provider = new EmailProvider(buildProviderOptions(emailCredential, 'email'));
  await provider.send({ to: preferences.alertEmail, subject, text: lines.join('\n') });
  return true;
}

export function notifyMessageFailure({ organizationId, message, error }) {
  sendOrgAlert({
    organizationId,
    preferenceKey: 'notifyOnFailure',
    subject: `[CIF] ${message.providerType} message to ${message.toAddress} failed`,
    lines: [
      `A ${message.providerType} message failed to send.`,
      '',
      `To:       ${message.toAddress}`,
      `Type:     ${message.type}`,
      `When:     ${new Date().toISOString()}`,
      `Error:    ${error.message}`,
      '',
      'Open the Messages screen in CIF for the full delivery timeline.'
    ]
  }).catch((alertError) => {
    console.error('failure alert could not be sent:', alertError.message);
  });
}

/**
 * The other half of the notifications settings: problems with webhooks rather
 * than with a send. Three things qualify, all of which mean events are being
 * lost silently — the failure mode you cannot notice by watching the console.
 *
 * `throttleKey` groups related alerts so one outage sends one email.
 * `force` bypasses that for terminal events, which are rare and must land.
 */
export function notifyWebhookError({ organizationId, subject, lines, throttleKey, force = false }) {
  if (!force && throttled(`${organizationId}:${throttleKey}`)) return;

  sendOrgAlert({ organizationId, preferenceKey: 'notifyOnWebhookError', subject, lines }).catch((alertError) => {
    console.error('webhook error alert could not be sent:', alertError.message);
  });
}
