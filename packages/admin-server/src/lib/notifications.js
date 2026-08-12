import { EmailProvider } from 'cif';
import { Setting } from '../models/Setting.js';
import { Credential } from '../models/Credential.js';
import { Provider } from '../models/Provider.js';
import { buildProviderOptions } from './providerOptions.js';

// Sends the "a message failed" alert, using the organization's own configured
// email credential. Deliberately fire-and-forget: a failing alert must never
// turn a recorded send-failure into a request failure as well.
export function notifyMessageFailure({ organizationId, message, error }) {
  deliverFailureAlert({ organizationId, message, error }).catch((alertError) => {
    console.error('failure alert could not be sent:', alertError.message);
  });
}

async function deliverFailureAlert({ organizationId, message, error }) {
  const setting = await Setting.findOne({ organizationId, group: 'notifications' });
  const preferences = setting?.value ?? {};

  if (!preferences.notifyOnFailure || !preferences.alertEmail) return;

  // Alerts go out over whichever email credential the organization has
  // configured — there is no platform-level mail account. Resolve the email
  // providers first: populate+match would still return a non-email credential
  // with a null providerId, since findOne matches before populating.
  const emailProviders = await Provider.find({ organizationId, type: 'email' }).select('_id');
  if (emailProviders.length === 0) return;

  const emailCredential = await Credential.findOne({
    organizationId,
    providerId: { $in: emailProviders.map((provider) => provider._id) }
  });

  if (!emailCredential) return;

  const provider = new EmailProvider(buildProviderOptions(emailCredential, 'email'));

  await provider.send({
    to: preferences.alertEmail,
    subject: `[CIF] ${message.providerType} message to ${message.toAddress} failed`,
    text: [
      `A ${message.providerType} message failed to send.`,
      '',
      `To:       ${message.toAddress}`,
      `Type:     ${message.type}`,
      `When:     ${new Date().toISOString()}`,
      `Error:    ${error.message}`,
      '',
      'Open the Messages screen in CIF for the full delivery timeline.'
    ].join('\n')
  });
}
