// Describes what a credential needs to look like per provider type — which
// fields exist, which ones are secret (encrypted at rest, masked on
// display) vs. plain config, and which are required. Mirrors how
// template-capabilities.js drives the Templates screen, but for Credentials.
export const PROVIDER_CREDENTIAL_FIELDS = {
  whatsapp: {
    label: 'WhatsApp',
    fields: [
      { key: 'accessToken', label: 'Access token', secret: true, required: true },
      { key: 'phoneNumberId', label: 'Phone number ID', secret: false, required: true },
      { key: 'wabaId', label: 'WhatsApp Business Account ID', secret: false, required: false },
      { key: 'verifyToken', label: 'Webhook verify token', secret: true, required: false }
    ]
  },
  email: {
    label: 'Email',
    fields: [
      { key: 'smtpHost', label: 'SMTP host', secret: false, required: true },
      { key: 'smtpPort', label: 'SMTP port', secret: false, required: true },
      { key: 'smtpUser', label: 'SMTP username', secret: false, required: true },
      { key: 'smtpPassword', label: 'SMTP password', secret: true, required: true },
      { key: 'fromAddress', label: 'From address', secret: false, required: true }
    ]
  },
  sms: {
    label: 'SMS',
    fields: [
      { key: 'accountSid', label: 'Twilio Account SID', secret: false, required: true },
      { key: 'authToken', label: 'Twilio Auth Token', secret: true, required: true },
      { key: 'fromNumber', label: 'From phone number', secret: false, required: true }
    ]
  },
  telegram: {
    label: 'Telegram',
    fields: [{ key: 'botToken', label: 'Bot token', secret: true, required: true }]
  }
};

export function getProviderCredentialFields(providerType) {
  const definition = PROVIDER_CREDENTIAL_FIELDS[providerType];
  if (!definition) {
    throw new Error(`Unknown provider type: ${providerType}`);
  }
  return definition;
}
