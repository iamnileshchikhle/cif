import { Framework, WhatsAppProvider } from '../src/index.js';

const app = new Framework();

const provider = new WhatsAppProvider({
  accessToken: process.env.WHATSAPP_ACCESS_TOKEN || 'demo-token',
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || 'demo-phone-id'
});

app.use(provider);

console.log('Registered providers:', app.getProviderNames());

const result = await app.send({
  provider: 'whatsapp',
  to: '919876543210',
  type: 'text',
  text: 'Hello from CIF'
});

console.log('Send result:', result);
