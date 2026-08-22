// Everything CIF can connect to, and how the connecting works.
//
// Two archetypes, taken from how the platforms themselves do it:
//
//   oauth  — you sign in to the platform, it hands us a token, and then you
//            choose which asset (a Page, an Instagram account, a phone number)
//            we should act on. Instagram, Facebook, TikTok, WhatsApp via Meta.
//   token  — you paste a secret you already hold. Telegram bots, SMTP, Twilio.
//            Not a lesser path: for these, a token genuinely is the interface.
//
// `messageProviderType` links a connector to the send implementation it uses.
// Null means we can connect and read the account, but sending isn't built yet —
// connecting and sending are separate capabilities and shouldn't be conflated.

export const CONNECTORS = {
  whatsapp: {
    label: 'WhatsApp',
    family: 'meta',
    auth: 'oauth',
    // WhatsApp predates the OAuth path here, so a pasted token still works and
    // is the only option until a Meta app is configured.
    tokenFallback: true,
    messageProviderType: 'whatsapp',
    asset: { label: 'phone number', plural: 'phone numbers' },
    scopes: ['whatsapp_business_management', 'whatsapp_business_messaging', 'business_management'],
    blurb: 'Send and receive on a WhatsApp Business number.',
    requiresReview: true
  },

  messenger: {
    label: 'Facebook Messenger',
    family: 'meta',
    auth: 'oauth',
    tokenFallback: false,
    // Connecting works; the send implementation is a separate piece of work.
    messageProviderType: null,
    asset: { label: 'Page', plural: 'Pages' },
    scopes: ['pages_show_list', 'pages_messaging', 'pages_read_engagement', 'pages_manage_metadata'],
    blurb: 'Read and reply to messages sent to your Facebook Page.',
    requiresReview: true
  },

  instagram: {
    label: 'Instagram',
    family: 'meta',
    auth: 'oauth',
    tokenFallback: false,
    messageProviderType: null,
    asset: { label: 'Instagram account', plural: 'Instagram accounts' },
    scopes: [
      'instagram_basic',
      'instagram_manage_messages',
      'instagram_manage_comments',
      'pages_show_list',
      'pages_read_engagement'
    ],
    blurb: 'Direct messages and comments on a professional Instagram account.',
    requiresReview: true,
    note: 'Instagram must be a Professional account linked to a Facebook Page.'
  },

  telegram: {
    label: 'Telegram',
    family: 'telegram',
    auth: 'token',
    messageProviderType: 'telegram',
    asset: { label: 'bot', plural: 'bots' },
    blurb: 'A Telegram bot you create with @BotFather.',
    requiresReview: false
  },

  email: {
    label: 'Email',
    family: 'smtp',
    auth: 'token',
    messageProviderType: 'email',
    asset: { label: 'mailbox', plural: 'mailboxes' },
    blurb: 'Any SMTP mailbox — your own server or a transactional provider.',
    requiresReview: false
  },

  sms: {
    label: 'SMS',
    family: 'twilio',
    auth: 'token',
    messageProviderType: 'sms',
    asset: { label: 'number', plural: 'numbers' },
    blurb: 'Text messages through a Twilio number.',
    requiresReview: false
  }
};

// Platforms CIF can demonstrate but not yet really connect. They're listed so
// the product can be shown end to end while the real integrations wait on each
// platform's developer programme — but `real: false` is carried everywhere so
// a demo is never mistaken for a live connection.
const DEMO_ONLY = {
  tiktok: {
    label: 'TikTok',
    blurb: 'Comments and direct messages on a TikTok Business account.',
    note: 'Requires a TikTok Business account and their Marketing Partner programme.'
  },
  twitter: {
    label: 'X / Twitter',
    blurb: 'Direct messages and mentions.',
    note: "X's API is paid; the tier decides what's possible."
  },
  youtube: {
    label: 'YouTube',
    blurb: 'Comments on your videos.',
    note: 'YouTube pushes new uploads but not comments — comments need polling against a quota.'
  },
  linkedin: {
    label: 'LinkedIn',
    blurb: 'Messages and comments on a Company Page.',
    note: 'Needs LinkedIn Marketing Developer Platform access.'
  }
};

for (const [key, platform] of Object.entries(DEMO_ONLY)) {
  CONNECTORS[key] = {
    ...platform,
    family: 'demo',
    auth: 'oauth',
    tokenFallback: false,
    messageProviderType: key,
    asset: { label: 'account', plural: 'accounts' },
    scopes: [],
    requiresReview: true,
    // No adapter exists, so the sign-in button can never be live for these.
    real: false
  };
}

// The ones with a working sign-in implementation behind them.
for (const key of ['whatsapp', 'messenger', 'instagram', 'telegram', 'email', 'sms']) {
  CONNECTORS[key].real = true;
}

// Instagram and Messenger are real channels for message purposes — a demo can
// use them, and messages can be stored against them — but nothing can send
// through them for real yet.
CONNECTORS.instagram.messageProviderType = 'instagram';
CONNECTORS.messenger.messageProviderType = 'messenger';

// Whether a real send implementation exists. Distinct from having a channel:
// every connector above has somewhere for messages to live, but only these
// four can actually deliver one.
for (const key of CONNECTOR_KEYS_INTERNAL()) {
  CONNECTORS[key].sendImplemented = ['whatsapp', 'email', 'sms', 'telegram'].includes(key);
}

function CONNECTOR_KEYS_INTERNAL() {
  return Object.keys(CONNECTORS);
}


// Each platform's own brand colour and a monogram fallback. The client draws
// the real mark on top of this colour; the monogram is only used for a channel
// we have no glyph for.
const BRAND = {
  whatsapp: { mono: 'W', tint: '#25D366' },
  messenger: { mono: 'M', tint: '#0084FF' },
  instagram: { mono: 'IG', tint: '#E1306C' },
  telegram: { mono: 'T', tint: '#26A5E4' },
  email: { mono: 'E', tint: '#6b6f7a' },
  sms: { mono: 'S', tint: '#7C5BD0' },
  tiktok: { mono: 'TT', tint: '#111114' },
  twitter: { mono: 'X', tint: '#0f0f10' },
  youtube: { mono: 'YT', tint: '#FF0000' },
  linkedin: { mono: 'in', tint: '#0A66C2' },
};

for (const [key, brand] of Object.entries(BRAND)) {
  if (CONNECTORS[key]) Object.assign(CONNECTORS[key], brand);
}

export const CONNECTOR_KEYS = Object.keys(CONNECTORS);

export function getConnector(key) {
  const connector = CONNECTORS[key];
  if (!connector) throw new Error(`Unknown connector: ${key}`);
  return connector;
}

/** The ones that go through a sign-in rather than a pasted secret. */
export function oauthConnectors() {
  return CONNECTOR_KEYS.filter((key) => CONNECTORS[key].auth === 'oauth');
}

// A connection is only usable while its token is valid. Tokens from OAuth
// expire; pasted ones don't announce it when they're revoked, which is why
// both still need a health check rather than being assumed good forever.
export const CONNECTION_STATUSES = ['active', 'expired', 'revoked', 'error'];
