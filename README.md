# Communication Integration Framework (CIF)

> **Build Once. Connect Everywhere.**

CIF is an open-source, provider-agnostic Node.js framework for business communication, plus a
multi-tenant admin console for configuring and operating it.

Instead of integrating WhatsApp, Email, SMS and Telegram separately — each with its own auth,
payload shapes, webhook format and error handling — you integrate CIF once and use one consistent
API across all of them.

**Status:** `0.0.1-alpha` · working prototype, not production-hardened (see
[What's not done](#whats-not-done)).

📐 [Design spec — flows, screens & schema](https://claude.ai/code/artifact/14b66eed-ac2c-45f1-830d-9c448385f16b?via=auto_preview)

---

## Contents

- [What's in the box](#whats-in-the-box)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Scripts](#scripts)
- [The admin console](#the-admin-console)
- [Providers](#providers)
- [Using CIF as a library](#using-cif-as-a-library)
- [API access](#api-access)
- [Receiving events (partner integration)](#receiving-events-partner-integration)
- [Testing](#testing)
- [What's not done](#whats-not-done)

---

## What's in the box

| Capability | Detail |
|---|---|
| **4 providers** | WhatsApp (Cloud API), Email (SMTP), SMS (Twilio), Telegram |
| **Multi-tenancy** | Organizations with full data isolation |
| **Plans & licensing** | Per-plan channel entitlements and enforced monthly send limits |
| **Message lifecycle** | Send → delivery receipt → read, with a per-message timeline |
| **Webhooks** | Public receiver for delivery receipts and inbound messages (WhatsApp, Twilio, Telegram) |
| **Templates** | Per-provider fields; WhatsApp goes to Meta for approval, others render locally |
| **Alerts** | Failed sends email you, over your own configured Email credential |
| **Plugin system** | Logger, Retry (exponential backoff), Analytics |
| **API keys** | Bearer-token auth for programmatic access |
| **Audit log** | Automatic record of credential, user, billing, key and settings changes |

---

## Architecture

An npm workspaces monorepo:

```
packages/
  core/           # the `cif` framework — no web/db dependencies
  admin-server/   # Express + MongoDB API
  admin-client/   # React + Vite admin console
postman/          # API collection for manual testing
```

`core` is deliberately kept usable on its own — an application that just wants to send messages can
depend on it without pulling in Express, React or MongoDB.

**Stack:** Node.js · Express · MongoDB (Mongoose) · React (Vite) · plain JavaScript, no TypeScript.

---

## Quick start

### Prerequisites

- **Node.js 20+** (developed on 24)
- **MongoDB** running locally on `27017` (or set `MONGODB_URI`)

### 1. Install

```bash
git clone https://github.com/nileshchikhle1102/cif.git
cd cif
npm install
```

### 2. Configure

```bash
cp packages/admin-server/.env.example packages/admin-server/.env
```

Then edit `packages/admin-server/.env`. Two values **must** be changed:

| Variable | Notes |
|---|---|
| `SESSION_SECRET` | Any long random string |
| `CREDENTIALS_ENCRYPTION_KEY` | 32 random bytes, base64. Generate with the command below |

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

> `CREDENTIALS_ENCRYPTION_KEY` encrypts provider secrets at rest. **Changing it later makes every
> stored credential undecryptable** — they'd need re-entering.

### 3. Seed

```bash
npm run seed:plans                                              # creates the 4 plans
npm run seed:admin -- --email you@example.com --password "atleast8chars"
```

The seeded user becomes an admin of a new organization. Useful flags:

- `--org "Acme Inc"` — name the organization
- `--plan growth` — start on a specific plan (default `demo`)
- `--superadmin` — create a **platform** superadmin instead (no organization; sees Platform Admin)

### 4. Run

```bash
npm run dev
```

- Admin console → **http://localhost:5173**
- API → **http://localhost:4000**

Sanity-check both are up with `npm run check`.

---

## Scripts

### Root

| Command | Does |
|---|---|
| `npm run dev` | Runs API + console together |
| `npm run dev:server` / `dev:client` | Run one side only |
| `npm run seed:plans` | Create/refresh the plans |
| `npm run seed:admin -- --email … --password …` | Create an admin (or superadmin) |
| `npm run check` | Health-check both servers |
| `npm test` | Run every workspace's tests |

### `admin-server`

| Command | Does |
|---|---|
| `npm run sync-indexes -w admin-server` | Reconcile MongoDB indexes. **Run after any index change** — Mongoose adds new indexes but never drops stale ones |
| `npm run backfill-organization -w admin-server` | Attach pre-multi-tenancy records to a default organization |

---

## The admin console

| Screen | Purpose |
|---|---|
| **Dashboard** | 24h send/failure stats, delivery rate, usage vs. plan limit, credential health, activity feed |
| **Providers** | Which channels your plan includes and whether a working credential exists |
| **Credentials** | Per-provider config. Secrets are encrypted at rest and masked; **Test** makes a real API call |
| **Templates** | Per-provider fields, `{{1}}` variables with example values, live preview, Meta submission |
| **Compose** | Send through any configured provider |
| **Messages** | Filterable, paginated log with a per-message delivery timeline |
| **Webhooks** | Copy-able callback URLs and a raw inbound event log |
| **Settings** | General · Appearance · Users & Access · Billing & Plan · Notifications · Developer · Data & Backup · Audit Log |
| **Platform Admin** | Superadmins only — every organization, plan changes, suspend/reactivate |

Roles: **admin** (full access) and **viewer** (read-only). Platform **superadmin** is separate and
operates across all organizations.

---

## Providers

Each needs different credentials, entered on the Credentials screen:

| Provider | Needs | Notes |
|---|---|---|
| **WhatsApp** | Access token, Phone number ID, (WABA ID, Verify token) | WABA ID required to submit templates for Meta approval |
| **Email** | SMTP host, port, username, password, from address | Any SMTP service — Gmail, SES, SendGrid, Mailgun, Postmark |
| **SMS** | Twilio Account SID, Auth Token, From number | |
| **Telegram** | Bot token | From @BotFather |

Gmail specifically needs an **app password** (requires 2-Step Verification enabled), and the from
address must match the authenticated account.

### Webhooks

Point your provider at the callback URL shown on the Webhooks screen:

```
https://your-host/webhooks/<credentialId>
```

Set `PUBLIC_WEBHOOK_BASE_URL` in `.env` when running behind a tunnel or proxy so the displayed URL
is correct. Delivery receipts advance a message's status; late/out-of-order events never downgrade
it (a late `delivered` won't overwrite `read`).

---

## Using CIF as a library

`packages/core` works standalone:

```js
import { Framework, WhatsAppProvider, createRetryPlugin } from 'cif';

const app = new Framework();

app.use(createRetryPlugin({ attempts: 3 }));
app.use(new WhatsAppProvider({
  accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID
}));

await app.send({ provider: 'whatsapp', to: '919876543210', type: 'text', text: 'Hello!' });
```

**Plugin hooks:** `beforeSend` (return `false` to block) · `afterSend` · `wrapSend` (wrap the send,
used by retry) · `onError`.

---

## API access

Create a key under **Settings → Developer**, then:

```bash
curl https://your-host/api/messages -H "Authorization: Bearer cif_sk_..."
```

Keys are shown once, stored only as a SHA-256 hash, scoped to their organization, and can't create
further keys or gain platform access.

`postman/CIF-Admin-API.postman_collection.json` covers the whole API — import it and only `baseUrl`
needs setting.

---

## Receiving events (partner integration)

Sending is a request you make. Knowing that a customer replied is not — so CIF pushes those to you
rather than making you poll `GET /api/messages` on a timer.

Register a URL under **Webhooks → Outgoing** (or `POST /api/webhook-endpoints`) and subscribe to what
you care about:

| Event | Fires when |
| --- | --- |
| `message.inbound` | Someone replies to you on any channel |
| `message.status` | A message you sent changes state — narrowed to the statuses you pick |
| `message.failed` | A send was rejected by the provider |

`message.status` is worth choosing carefully. A message walks `queued → sent → delivered → read`, so
subscribing to all four is roughly four requests per message; the default is `delivered` and `failed`.

### The request you'll receive

```http
POST /your/endpoint
X-CIF-Event:      message.inbound
X-CIF-Delivery:   0f9c2e18-...        # stable across retries — dedupe on this
X-CIF-Timestamp:  1755100000
X-CIF-Signature:  sha256=9a1f...

{
  "id": "0f9c2e18-...",
  "type": "message.inbound",
  "createdAt": "2026-08-13T08:20:33.079Z",
  "organizationId": "6a7c...",
  "data": {
    "id": "6a7d7e51ffb836789c162607",
    "direction": "inbound",
    "providerType": "whatsapp",
    "status": "delivered",
    "from": "919876543210",
    "payload": { "text": { "body": "Do you still have the blue one in stock?" } }
  }
}
```

### Verifying it

The signature covers `timestamp.body`, not the body alone — so rejecting stale timestamps is what
stops a captured request being replayed at you later.

```js
import crypto from 'node:crypto';

app.post('/hooks/cif', express.raw({ type: 'application/json' }), (req, res) => {
  const timestamp = req.get('X-CIF-Timestamp');
  const expected = `sha256=${crypto
    .createHmac('sha256', process.env.CIF_WEBHOOK_SECRET)
    .update(`${timestamp}.${req.body}`)     // req.body is the raw buffer, not parsed JSON
    .digest('hex')}`;

  const a = Buffer.from(req.get('X-CIF-Signature') ?? '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(401);
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return res.sendStatus(401);

  handle(JSON.parse(req.body));           // then queue it and answer fast
  res.sendStatus(200);
});
```

Two things that bite people: verify against the **raw** body (re-serializing parsed JSON changes the
bytes and the signature won't match), and answer quickly — anything other than a 2xx is treated as a
failure and retried.

### Delivery guarantees

- **At least once.** A retry after a timeout can mean you see an event you already processed —
  dedupe on `X-CIF-Delivery`.
- **Retried for about an hour** — 6 attempts at 10s, 30s, 2m, 10m, 1h. Attempts are persisted, so a
  CIF restart mid-backoff doesn't drop your events.
- **Auto-disabled after 15 consecutive failures**, with a callout in the console. Events raised while
  an endpoint is off are not resent — re-enable it, then replay what you need from the delivery log.
- **Not ordered.** Two events about the same message can arrive out of order; `data.status` is the
  state at the time of the event.

Use **Send test** on the endpoint to fire a `ping` and see the exact response your server gave.

---

## Testing

```bash
npm test
```

Server tests use real MongoDB databases (separate per suite, dropped afterwards) and make real
network calls to providers, asserting that bad credentials fail *gracefully* rather than mocking
success. **MongoDB must be running.**

---

## What's not done

Being explicit, because "works" and "production-ready" are different things:

**Functional gaps**
- **No payment gateway** — plan changes take effect immediately without charging
- Logo/favicon are URLs, not uploads (needs object storage)
- Outbound webhook deliveries run in-process. Fine for one box; a busy deployment
  wants the sweeper as its own worker (the state is already in Mongo, so this is a
  move, not a rewrite)
- No partner-scoped provisioning API — a reseller can't create or list customer
  organizations without a superadmin session
- Instagram and Messenger can be *connected* but not messaged through yet —
  connecting and sending are separate pieces of work
- TikTok, X, YouTube and LinkedIn exist as demos only. Each needs its own
  developer programme before a real connector is worth writing
- Connecting somebody else's Instagram or Facebook page needs a Meta app with
  advanced permissions, which needs App Review and Business Verification —
  weeks of process, not code, and it can't start until the app is deployed
- Flows have no delay/wait step, so nothing schedules a follow-up yet
- Email has no webhook — SMTP offers no delivery callback, so email sends have
  no delivered/read status the way WhatsApp and SMS do

**Production hardening — not started**
- No rate limiting, security review, or load testing
- Secrets live in a plaintext `.env`; no KMS
- No deployment setup (Docker/CI-CD), monitoring, or backup strategy
- No tax/GST invoicing or data-retention policy

**Open decisions**
- Payment provider (Stripe vs. Razorpay), real pricing, and trial length — the seeded plans are
  placeholders, not researched pricing

---

## Roadmap

| Phase | Status |
|---|---|
| Framework foundation — config, event bus, lifecycle | ✅ Done |
| WhatsApp provider — messages, media, templates, webhooks | ✅ Done |
| Plugin system — logger, retry, analytics | ✅ Done |
| Admin console — multi-tenancy, billing, all screens | ✅ Done |
| Email · SMS · Telegram providers | ✅ Done |
| Usage enforcement, cross-provider webhooks & templates, failure alerts | ✅ Done |
| Outbound webhooks to partner systems, in-app help, webhook error alerts | ✅ Done |
| Conversation inbox across all channels | ✅ Done |
| Flow engine — triggers, conditions, actions, run log | ✅ Done |
| Connection framework — OAuth, asset selection, token lifecycle | ✅ Done |
| Demo mode — every channel demonstrable end to end | ✅ Done |
| Instagram / Messenger send + receive | ⬜ Next — gated on Meta App Review |
| Visual flow builder | ⬜ Future |
| Payment gateway | ⬜ Next |
| Production hardening | ⬜ Not started |
| Slack · Microsoft Teams | ⬜ Future |

---

## Contributing

Issues and pull requests welcome. Please open an issue before large changes.

## License

MIT

## Author

**Nilesh Chikhle** — Software Developer · Node.js · React.js
