import { getProviderCredentialFields, WhatsAppProvider, EmailProvider, SmsProvider, TelegramProvider } from 'cif';
import { decryptSecret } from './crypto.js';

// Reconstructs the plain options object a cif provider constructor expects
// from a stored Credential document — decrypting secret fields, flattening
// config fields — regardless of which provider type it is.
export function buildProviderOptions(credential, providerType) {
  const definition = getProviderCredentialFields(providerType);
  const config = credential.config instanceof Map ? Object.fromEntries(credential.config) : credential.config ?? {};
  const options = { ...config };

  for (const field of definition.fields) {
    if (field.secret && credential.secrets.has(field.key)) {
      options[field.key] = decryptSecret(credential.secrets.get(field.key));
    }
  }

  return options;
}

const PROVIDER_CLASSES = {
  whatsapp: WhatsAppProvider,
  email: EmailProvider,
  sms: SmsProvider,
  telegram: TelegramProvider
};

// Turns a stored Credential into a live, ready-to-use cif provider instance.
export function instantiateProvider(credential, providerType) {
  const ProviderClass = PROVIDER_CLASSES[providerType];
  if (!ProviderClass) {
    throw new Error(`No provider implementation for type: ${providerType}`);
  }
  return new ProviderClass(buildProviderOptions(credential, providerType));
}
