// The help widget's answers. Deliberately hand-written rather than generated
// from the docs: an answer here names the actual screen, tab, and field the
// user is looking at, which a generic doc paragraph doesn't.
//
// Shape of a topic:
//   id        stable slug, referenced by `related`
//   title     what the user would ask, phrased as they'd ask it
//   keywords  extra words to match on that aren't already in title/body
//   adminOnly the action needs the admin role — viewers get told so
//   link      { to, label } deep link to the screen that does the thing
//   blocks    ordered content: { p } paragraph, { steps } ordered list,
//             { note } aside, { code } literal
//   related   ids of the questions someone asks next

export const TOPICS = [
  {
    id: 'connect-whatsapp',
    title: 'How do I connect WhatsApp?',
    keywords: ['meta', 'facebook', 'wa', 'business', 'phone number id', 'access token', 'waba'],
    adminOnly: true,
    link: { to: '/credentials', label: 'Open Credentials' },
    blocks: [
      { p: 'WhatsApp goes through the Meta Cloud API, so you need a Meta developer account with a WhatsApp app set up first.' },
      {
        steps: [
          'In Meta’s dashboard, open WhatsApp → API Setup and copy your access token, phone number ID, and WhatsApp Business Account ID.',
          'Here, go to Credentials → the WhatsApp tab → Add credential, and paste those in.',
          'Set a webhook verify token — any string you choose. You’ll paste the same one into Meta.',
          'Go to Webhooks → Incoming, copy the callback URL for this credential, and register it in Meta along with that verify token.',
          'Back on Credentials, use Test to confirm it works.'
        ]
      },
      {
        note: 'While your Meta app is in development mode, you can only message numbers you’ve added to its verified recipient list. Sends to anyone else fail.'
      }
    ],
    related: ['template-approval', 'send-failed', 'webhooks-incoming']
  },
  {
    id: 'connect-email',
    title: 'How do I set up email sending?',
    keywords: ['smtp', 'gmail', 'nodemailer', 'mail', 'app password', 'from address'],
    adminOnly: true,
    link: { to: '/credentials', label: 'Open Credentials' },
    blocks: [
      { p: 'Email is plain SMTP, so anything with SMTP credentials works — Gmail, your own mail server, or a transactional provider.' },
      {
        steps: [
          'Credentials → the Email tab → Add credential.',
          'Fill in SMTP host, port, username, password, and the From address.',
          'Use Test to send yourself a real message and confirm it lands.'
        ]
      },
      {
        note: 'Gmail needs an app password, not your normal one — regular account passwords are rejected for SMTP. Port 587 with STARTTLS is the usual choice.'
      },
      { p: 'One limitation to know: SMTP has no delivery callback, so email sends never show delivered or read status the way WhatsApp and SMS do.' }
    ],
    related: ['delivery-status', 'send-failed']
  },
  {
    id: 'connect-sms',
    title: 'How do I set up SMS?',
    keywords: ['twilio', 'text message', 'account sid', 'auth token', 'from number'],
    adminOnly: true,
    link: { to: '/credentials', label: 'Open Credentials' },
    blocks: [
      { p: 'SMS runs on Twilio.' },
      {
        steps: [
          'From your Twilio console, copy your Account SID, Auth Token, and a phone number you own.',
          'Credentials → the SMS tab → Add credential, and paste those in.',
          'For delivery receipts, copy the callback URL from Webhooks → Incoming into that number’s messaging configuration in Twilio.'
        ]
      }
    ],
    related: ['delivery-status', 'webhooks-incoming']
  },
  {
    id: 'connect-telegram',
    title: 'How do I set up Telegram?',
    keywords: ['bot token', 'botfather', 'chat id'],
    adminOnly: true,
    link: { to: '/credentials', label: 'Open Credentials' },
    blocks: [
      { p: 'Telegram needs a bot, which you create by messaging @BotFather.' },
      {
        steps: [
          'Message @BotFather on Telegram, send /newbot, and copy the token it gives you.',
          'Credentials → the Telegram tab → Add credential, and paste the bot token.'
        ]
      },
      { note: 'Telegram addresses recipients by numeric chat ID, not by username. A user has to message your bot first before you can message them.' }
    ],
    related: ['send-message']
  },
  {
    id: 'template-approval',
    title: 'How do I get a WhatsApp template approved?',
    keywords: ['meta approval', 'rejected', 'pending', 'submit', 'category', 'marketing', 'utility'],
    adminOnly: true,
    link: { to: '/templates', label: 'Open Templates' },
    blocks: [
      {
        p: 'WhatsApp templates are approved by Meta, not by us. You write the template here, submit it, and Meta reviews it — usually within minutes to a few hours.'
      },
      {
        steps: [
          'Templates → New template → pick WhatsApp.',
          'Give it a name, language, category, and body. Every {{1}} placeholder needs an example value, or Meta rejects it.',
          'Submit — the status becomes pending.',
          'Use Refresh status to pull Meta’s decision.'
        ]
      },
      {
        note: 'Rejections are usually a category mismatch — promotional wording submitted as Utility. Fix the wording or resubmit under Marketing.'
      },
      { p: 'Email, SMS and Telegram templates need no approval. They’re stored here and rendered at send time.' }
    ],
    related: ['template-variables', 'send-message', 'session-window']
  },
  {
    id: 'template-variables',
    title: 'How do template variables work?',
    keywords: ['placeholder', '{{1}}', 'substitute', 'personalise', 'personalize', 'merge field'],
    link: { to: '/templates', label: 'Open Templates' },
    blocks: [
      { p: 'Placeholders are numbered and substituted in order at send time.' },
      { code: 'Hi {{1}}, your order {{2}} ships on {{3}}.' },
      { p: 'On the Compose screen you’ll get one input per placeholder. Repeating {{1}} twice reuses the same value.' },
      { note: 'A placeholder with no value supplied is left in the message as-is, rather than sent blank — so it’s obvious something was missed.' }
    ],
    related: ['template-approval', 'send-message']
  },
  {
    id: 'send-message',
    title: 'How do I send a message?',
    keywords: ['compose', 'test send', 'to', 'recipient'],
    adminOnly: true,
    link: { to: '/compose', label: 'Open Compose' },
    blocks: [
      {
        steps: [
          'Compose → pick the credential to send through.',
          'Choose the message type — text, template, or media, depending on what the channel supports.',
          'Fill in the recipient and the content, then Send.'
        ]
      },
      { p: 'Every send is recorded on the Messages screen with its full delivery timeline, whether it succeeded or not.' }
    ],
    related: ['send-failed', 'delivery-status', 'template-variables']
  },
  {
    id: 'send-failed',
    title: 'Why did my message fail?',
    keywords: ['error', 'not sending', 'failed', '502', 'rejected', 'not delivered', 'broken'],
    link: { to: '/messages', label: 'Open Messages' },
    blocks: [
      { p: 'Open the message on the Messages screen — its timeline shows the provider’s own error, which is almost always the real answer.' },
      { p: 'The usual causes:' },
      {
        steps: [
          'The recipient isn’t on Meta’s verified list while your app is still in development mode.',
          'You’re outside WhatsApp’s 24-hour window and sending free-form text instead of an approved template.',
          'The credential is wrong or expired — run Test on it from the Credentials screen.',
          'Your plan’s monthly message allowance is used up, which shows as a payment-required error rather than a provider error.'
        ]
      },
      { note: 'A send that only succeeded after retrying shows its retry attempts on the timeline, so a flaky provider looks different from a hard failure.' }
    ],
    related: ['session-window', 'plan-limits', 'delivery-status']
  },
  {
    id: 'session-window',
    title: 'What is the WhatsApp 24-hour window?',
    keywords: ['session', 'free form', '131047', 're-engage', 'expired'],
    blocks: [
      {
        p: 'WhatsApp only lets you send free-form messages within 24 hours of the customer’s last message to you. After that, the window closes.'
      },
      { p: 'To reach them again you must send an approved template. That reopens the window once they reply.' },
      { note: 'This is Meta’s rule, not ours — there’s no setting here that changes it.' }
    ],
    related: ['template-approval', 'send-failed']
  },
  {
    id: 'delivery-status',
    title: 'What do the message statuses mean?',
    keywords: ['queued', 'sent', 'delivered', 'read', 'blocked', 'timeline'],
    link: { to: '/messages', label: 'Open Messages' },
    blocks: [
      {
        steps: [
          'queued — accepted here, not yet handed to the provider.',
          'sent — the provider took it.',
          'delivered — it reached the recipient’s device.',
          'read — the recipient opened it.',
          'failed — the provider rejected it; the timeline has the reason.',
          'blocked — stopped before sending, usually by a plan limit.'
        ]
      },
      {
        note: 'Statuses only move forward. A late "delivered" arriving after "read" won’t downgrade the message. Email stops at sent, because SMTP has no delivery callback.'
      }
    ],
    related: ['send-failed', 'webhooks-incoming']
  },
  {
    id: 'webhooks-incoming',
    title: 'How do I receive replies and delivery receipts?',
    keywords: ['callback url', 'verify token', 'inbound', 'provider webhook', 'subscribe'],
    adminOnly: true,
    link: { to: '/webhooks', label: 'Open Webhooks' },
    blocks: [
      { p: 'Each credential gets its own callback URL. Paste it into the provider’s dashboard and they’ll start reporting back.' },
      {
        steps: [
          'Webhooks → Incoming → copy the callback URL for the credential.',
          'Paste it into the provider’s webhook settings (Meta, Twilio, or Telegram).',
          'For WhatsApp, also supply the same verify token you saved on the credential — Meta uses it for its subscription handshake.'
        ]
      },
      { note: 'Your CIF instance must be reachable from the internet. On a laptop, put a tunnel in front of it first.' }
    ],
    related: ['webhooks-outgoing', 'delivery-status']
  },
  {
    id: 'webhooks-outgoing',
    title: 'How do I push events into my own system?',
    keywords: ['crm', 'partner', 'integration', 'signature', 'hmac', 'forward', 'push', 'subscribe events'],
    adminOnly: true,
    link: { to: '/webhooks', label: 'Open Webhooks' },
    blocks: [
      {
        p: 'Register a URL under Webhooks → Outgoing and CIF will POST events to it as they happen, so your system doesn’t have to poll.'
      },
      {
        steps: [
          'Webhooks → Outgoing → Add an endpoint with your HTTPS URL.',
          'Pick your events: inbound messages, delivery status, send failures.',
          'Copy the signing secret and verify every request against it.',
          'Use Send test to confirm your server answers before you rely on it.'
        ]
      },
      {
        note: 'Delivery is at-least-once and retried for about an hour, so dedupe on the X-CIF-Delivery header. Each status you subscribe to is another request per message — most integrations only need delivered and failed.'
      }
    ],
    related: ['api-keys', 'webhooks-incoming']
  },
  {
    id: 'api-keys',
    title: 'How do I use the API from my own code?',
    keywords: ['api key', 'token', 'bearer', 'developer', 'programmatic', 'integrate', 'curl'],
    adminOnly: true,
    link: { to: '/settings', label: 'Open Settings → Developer' },
    blocks: [
      { p: 'Create a key under Settings → Developer, then send it as a bearer token.' },
      { code: 'curl https://your-host/api/messages \\\n  -H "Authorization: Bearer cif_sk_..."' },
      {
        note: 'The key is shown once and stored only as a hash — if you lose it, create another. It’s scoped to your organization and can’t create further keys.'
      }
    ],
    related: ['webhooks-outgoing', 'plan-limits']
  },
  {
    id: 'plan-limits',
    title: 'Why am I being asked to upgrade?',
    keywords: ['402', 'payment required', 'quota', 'limit', 'plan', 'upgrade', 'billing', 'allowance', 'seats'],
    link: { to: '/settings', label: 'Open Settings → Billing & Plan' },
    blocks: [
      { p: 'Your plan controls three things: which channels you can use, how many messages you can send a month, and how many users you can have.' },
      { p: 'Hitting any of them gives you a payment-required error naming the limit you reached. The Dashboard shows this month’s usage against your allowance.' },
      { note: 'The monthly count includes failed attempts, because they still cost a call to the provider.' }
    ],
    related: ['invite-users', 'suspended']
  },
  {
    id: 'invite-users',
    title: 'How do I add someone to my team?',
    keywords: ['user', 'invite', 'colleague', 'role', 'admin', 'viewer', 'permission', 'access'],
    adminOnly: true,
    link: { to: '/settings', label: 'Open Settings → Users & Access' },
    blocks: [
      { p: 'Settings → Users & Access → add them with an email, a password, and a role.' },
      {
        steps: [
          'admin — can do everything: credentials, templates, sending, settings.',
          'viewer — can see everything but change nothing.'
        ]
      },
      { note: 'Your plan may cap how many users you can have.' }
    ],
    related: ['plan-limits', 'change-password']
  },
  {
    id: 'change-password',
    title: 'How do I change my password or name?',
    keywords: ['profile', 'account', 'reset', 'display name', 'email address'],
    link: { to: '/profile', label: 'Open your profile' },
    blocks: [
      { p: 'Click your avatar in the top-right corner → Your profile. You can change your display name and your password there.' },
      {
        note: 'Changing a password needs your current one. Your email can’t be changed — it’s your sign-in identifier — and only an admin can change your role.'
      }
    ],
    related: ['invite-users']
  },
  {
    id: 'branding',
    title: 'Can I put my own logo and colours on this?',
    keywords: ['white label', 'theme', 'dark mode', 'logo', 'favicon', 'colour', 'color', 'brand', 'product name'],
    adminOnly: true,
    link: { to: '/settings', label: 'Open Settings → Appearance' },
    blocks: [
      { p: 'Settings → Appearance. You can set the product name, logo, favicon, accent colour, background, and whether the console follows light, dark, or the system theme.' },
      { note: 'Logo and favicon are URLs today, not uploads — host the image somewhere and paste the link.' }
    ],
    related: ['invite-users']
  },
  {
    id: 'suspended',
    title: 'Why is everything read-only?',
    keywords: ['suspended', 'blocked', '403', 'cannot save', 'canceled', 'cancelled'],
    blocks: [
      { p: 'Your organization has been suspended. Your data stays fully readable so you can see what you had, but changes are blocked.' },
      { p: 'Contact support to reactivate it.' }
    ],
    related: ['plan-limits']
  }
];

export const SUGGESTED_TOPIC_IDS = ['connect-whatsapp', 'send-failed', 'template-approval', 'webhooks-outgoing', 'plan-limits'];

export function getTopic(id) {
  return TOPICS.find((topic) => topic.id === id) ?? null;
}
