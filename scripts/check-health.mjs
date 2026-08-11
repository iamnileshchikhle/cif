const API_URL = process.env.API_URL || 'http://localhost:4000';
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';

const checks = [
  {
    name: 'admin-server /api/health',
    run: async () => {
      const response = await fetch(`${API_URL}/api/health`);
      const body = await response.json();
      if (!response.ok || body.status !== 'ok') {
        throw new Error(`unexpected response: ${response.status} ${JSON.stringify(body)}`);
      }
    }
  },
  {
    name: 'admin-server /api/auth/me rejects when logged out',
    run: async () => {
      const response = await fetch(`${API_URL}/api/auth/me`);
      if (response.status !== 401) {
        throw new Error(`expected 401, got ${response.status}`);
      }
    }
  },
  {
    name: 'admin-client dev server responds',
    run: async () => {
      const response = await fetch(CLIENT_URL);
      if (!response.ok) {
        throw new Error(`unexpected status: ${response.status}`);
      }
    }
  }
];

let failed = false;

for (const check of checks) {
  try {
    await check.run();
    console.log(`ok   ${check.name}`);
  } catch (error) {
    failed = true;
    console.log(`fail ${check.name} — ${error.message}`);
  }
}

if (failed) {
  console.log('\nOne or more checks failed. Is `npm run dev` running in another terminal?');
  process.exit(1);
}

console.log('\nAll checks passed.');
