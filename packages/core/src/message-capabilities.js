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
      text: { label: 'Email', fields: ['subject', 'text'] }
    }
  },
  sms: {
    label: 'SMS',
    toLabel: 'Recipient phone number',
    toPlaceholder: '+919876543210',
    messageTypes: {
      text: { label: 'Text', fields: ['text'] }
    }
  },
  telegram: {
    label: 'Telegram',
    toLabel: 'Chat ID',
    toPlaceholder: '123456789',
    messageTypes: {
      text: { label: 'Text', fields: ['text'] }
    }
  }
};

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
