export const TEMPLATE_CAPABILITIES = {
  whatsapp: {
    label: 'WhatsApp',
    fields: ['language', 'category'],
    languageDefault: 'en_US',
    categoryOptions: ['utility', 'marketing', 'authentication'],
    requiresApproval: true,
    statusOptions: ['draft', 'pending', 'approved', 'rejected'],
    bodyMaxLength: null
  },
  email: {
    label: 'Email',
    fields: ['subject'],
    languageDefault: null,
    categoryOptions: null,
    requiresApproval: false,
    statusOptions: ['draft', 'active'],
    bodyMaxLength: null
  },
  sms: {
    label: 'SMS',
    fields: [],
    languageDefault: null,
    categoryOptions: null,
    requiresApproval: false,
    statusOptions: ['draft', 'active'],
    bodyMaxLength: 160
  },
  telegram: {
    label: 'Telegram',
    fields: [],
    languageDefault: null,
    categoryOptions: null,
    requiresApproval: false,
    statusOptions: ['draft', 'active'],
    bodyMaxLength: null
  }
};

export const TEMPLATE_PROVIDER_TYPES = Object.keys(TEMPLATE_CAPABILITIES);

export function getTemplateCapabilities(providerType) {
  const capabilities = TEMPLATE_CAPABILITIES[providerType];
  if (!capabilities) {
    throw new Error(`Unknown provider type: ${providerType}`);
  }
  return capabilities;
}
