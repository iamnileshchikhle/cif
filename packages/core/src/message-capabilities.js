// What each provider type can actually send, and which fields a given
// message type needs. Drives the Compose screen's form the same way
// TEMPLATE_CAPABILITIES drives Templates.
//
// `to` is always required; `toLabel`/`toPlaceholder` describe what an
// address looks like for that provider so the UI can ask for it properly.
export const MESSAGE_CAPABILITIES = {
  whatsapp: {
    label: 'WhatsApp',
    toLabel: 'Recipient phone number',
    toPlaceholder: '+919876543210',
    messageTypes: {
      text: { label: 'Text', fields: ['text'] },
      template: { label: 'Template', fields: ['templateName', 'templateLanguage', 'templateVariables'] },
      image: { label: 'Image', fields: ['link', 'caption'] },
      document: { label: 'Document', fields: ['link', 'caption', 'filename'] },
      audio: { label: 'Audio', fields: ['link'] },
      video: { label: 'Video', fields: ['link', 'caption'] },
      sticker: { label: 'Sticker', fields: ['link'] }
    }
  },
  email: {
    label: 'Email',
    toLabel: 'Recipient email address',
    toPlaceholder: 'customer@example.com',
    messageTypes: {
      text: { label: 'Email', fields: ['subject', 'text'] },
      // Unlike WhatsApp — where Meta stores the template and we send a
      // reference to it — these providers have no server-side template
      // concept. We render our own stored template locally and send the
      // resulting plain text.
      template: { label: 'From template', fields: ['templateName', 'templateVariables'], rendersLocally: true }
    }
  },
  sms: {
    label: 'SMS',
    toLabel: 'Recipient phone number',
    toPlaceholder: '+919876543210',
    messageTypes: {
      text: { label: 'Text', fields: ['text'] },
      template: { label: 'From template', fields: ['templateName', 'templateVariables'], rendersLocally: true }
    }
  },
  telegram: {
    label: 'Telegram',
    toLabel: 'Chat ID',
    toPlaceholder: '123456789',
    messageTypes: {
      text: { label: 'Text', fields: ['text'] },
      template: { label: 'From template', fields: ['templateName', 'templateVariables'], rendersLocally: true }
    }
  },
  ...socialChannels()
};

// The social DM channels all work the same way from CIF's side: text in, text
// out, addressed by the platform's own id for a person. Declared from one
// shape rather than repeated six times, so they cannot drift apart.
function socialChannels() {
  const channels = {
    instagram: { label: 'Instagram', toLabel: 'Instagram user ID', toPlaceholder: '17841400000000000' },
    messenger: { label: 'Facebook Messenger', toLabel: 'Page-scoped user ID', toPlaceholder: '1234567890123456' },
    tiktok: { label: 'TikTok', toLabel: 'TikTok user ID', toPlaceholder: '7000000000000000000' },
    twitter: { label: 'X / Twitter', toLabel: 'X user ID', toPlaceholder: '1234567890' },
    youtube: { label: 'YouTube', toLabel: 'Channel ID', toPlaceholder: 'UC0000000000000000000000' },
    linkedin: { label: 'LinkedIn', toLabel: 'Member URN', toPlaceholder: 'urn:li:person:AAAA' }
  };

  return Object.fromEntries(
    Object.entries(channels).map(([key, channel]) => [
      key,
      {
        ...channel,
        social: true,
        messageTypes: {
          text: { label: 'Message', fields: ['text'] },
          image: { label: 'Image', fields: ['link', 'caption'] }
        }
      }
    ])
  );
}

// Everything a Message can be, which is wider than what Templates and the
// paste-a-credential form support. Templates still key off
// TEMPLATE_PROVIDER_TYPES so the social channels don't grow tabs they can't
// fill, but a message or a conversation can exist on any of these.
export const ALL_PROVIDER_TYPES = Object.keys(MESSAGE_CAPABILITIES);
export const SOCIAL_PROVIDER_TYPES = ALL_PROVIDER_TYPES.filter((type) => MESSAGE_CAPABILITIES[type].social);

// Substitutes {{1}}, {{2}}, … in a stored template body with the supplied
// values. Used for providers that have no server-side template support.
export function renderTemplateBody(body, values = []) {
  return (body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (match, n) => {
    const value = values[Number(n) - 1];
    return value === undefined || value === '' ? match : String(value);
  });
}

export function getMessageCapabilities(providerType) {
  const capabilities = MESSAGE_CAPABILITIES[providerType];
  if (!capabilities) {
    throw new Error(`Unknown provider type: ${providerType}`);
  }
  return capabilities;
}

export function getMessageTypeFields(providerType, messageType) {
  const capabilities = getMessageCapabilities(providerType);
  const definition = capabilities.messageTypes[messageType];
  if (!definition) {
    throw new Error(`${capabilities.label} does not support message type: ${messageType}`);
  }
  return definition;
}
