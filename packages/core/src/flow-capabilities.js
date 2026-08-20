// What a flow is allowed to be made of. Same pattern as the template and
// credential registries: one description of the vocabulary, imported by the
// server that executes flows and the client that edits them, so the editor
// can't offer something the engine won't run.
//
// Adding a trigger or action means adding an entry here and a handler in the
// engine — not touching the models, the routes, or the editor.

export const FLOW_TRIGGERS = {
  'message.inbound': {
    label: 'Someone sends a message',
    hint: 'Runs when a customer writes to you on any connected channel.',
    // Free-form replies are safe here by definition: they just messaged us, so
    // WhatsApp's 24-hour window is open.
    windowSafe: true,
    config: [
      {
        key: 'match',
        label: 'Only when the message',
        type: 'select',
        default: 'any',
        options: [
          { value: 'any', label: 'is anything' },
          { value: 'contains', label: 'contains any of these words' },
          { value: 'equals', label: 'is exactly' },
          { value: 'starts_with', label: 'starts with' }
        ]
      },
      {
        key: 'keywords',
        label: 'Words',
        type: 'list',
        hint: 'Case-insensitive. Any one of them matching is enough.',
        showWhen: { key: 'match', notEquals: 'any' }
      }
    ]
  },

  'message.status': {
    label: 'A message you sent changes status',
    hint: 'Runs on delivery updates from the provider.',
    windowSafe: false,
    config: [
      {
        key: 'statuses',
        label: 'Which statuses',
        type: 'multiselect',
        default: ['delivered'],
        options: [
          { value: 'sent', label: 'sent' },
          { value: 'delivered', label: 'delivered' },
          { value: 'read', label: 'read' },
          { value: 'failed', label: 'failed' }
        ]
      }
    ]
  },

  'message.failed': {
    label: 'A message fails to send',
    hint: 'Runs when a provider rejects something you sent.',
    windowSafe: false,
    config: []
  }
};

// The fields a condition can test, and what each one means in plain terms.
// Kept small on purpose: every field here is one the engine actually populates.
export const FLOW_FIELDS = [
  { key: 'message.text', label: 'Message text' },
  { key: 'message.type', label: 'Message type' },
  { key: 'message.status', label: 'Message status' },
  { key: 'providerType', label: 'Channel' },
  { key: 'contact', label: 'Contact (number or address)' },
  { key: 'conversation.isNew', label: 'First message from this contact' }
];

export const FLOW_OPERATORS = {
  equals: { label: 'is exactly', needsValue: true },
  not_equals: { label: 'is not', needsValue: true },
  contains: { label: 'contains', needsValue: true },
  not_contains: { label: 'does not contain', needsValue: true },
  starts_with: { label: 'starts with', needsValue: true },
  is_empty: { label: 'is empty', needsValue: false },
  is_not_empty: { label: 'is not empty', needsValue: false }
};

export const FLOW_ACTIONS = {
  'send.text': {
    label: 'Send a message',
    hint: 'Replies to the contact on the channel they used.',
    // WhatsApp will only deliver this inside the 24-hour window, so the engine
    // refuses it on triggers that can fire outside one.
    requiresOpenWindow: true,
    config: [
      {
        key: 'text',
        label: 'Message',
        type: 'textarea',
        required: true,
        hint: 'Use {{contact}} or {{message.text}} to include details from what triggered this.'
      }
    ]
  },

  'send.template': {
    label: 'Send an approved template',
    hint: 'The only thing WhatsApp delivers outside the 24-hour window.',
    requiresOpenWindow: false,
    config: [
      { key: 'templateName', label: 'Template', type: 'template', required: true },
      { key: 'templateVariables', label: 'Values for the placeholders', type: 'list' }
    ]
  },

  'http.request': {
    label: 'Call a URL',
    hint: 'Posts the event to your own system — a CRM, a sheet, anything that accepts JSON.',
    requiresOpenWindow: false,
    config: [
      { key: 'url', label: 'URL', type: 'text', required: true },
      {
        key: 'method',
        label: 'Method',
        type: 'select',
        default: 'POST',
        options: [
          { value: 'POST', label: 'POST' },
          { value: 'GET', label: 'GET' }
        ]
      }
    ]
  },

  'notify.email': {
    label: 'Email someone',
    hint: 'For handing a conversation to a human.',
    requiresOpenWindow: false,
    config: [
      { key: 'to', label: 'Send to', type: 'text', required: true },
      { key: 'subject', label: 'Subject', type: 'text', required: true },
      { key: 'body', label: 'Body', type: 'textarea', required: true }
    ]
  }
};

export const FLOW_TRIGGER_TYPES = Object.keys(FLOW_TRIGGERS);
export const FLOW_ACTION_TYPES = Object.keys(FLOW_ACTIONS);

/**
 * Substitutes {{field}} references from the flow context into a string.
 * Deliberately not an expression language — a template that can only read
 * named fields can't be made to do anything surprising.
 */
export function renderFlowText(text, context) {
  if (typeof text !== 'string') return '';

  return text.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (whole, path) => {
    const value = path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), context);
    // An unknown field is left visible rather than blanked, so a typo in the
    // editor shows up in the message instead of silently vanishing.
    return value === undefined || value === null ? whole : String(value);
  });
}
