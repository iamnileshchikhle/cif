import { getProviderCredentialFields, WhatsAppProvider, EmailProvider, SmsProvider, TelegramProvider, DemoProvider } from 'cif';
import { decryptSecret } from './crypto.js';

// Reconstructs the plain options object a cif provider constructor expects
// from a stored Credential document — decrypting secret fields, flattening
// config fields — regardless of which provider type it is.
function configOf(credential) {
  return credential.config instanceof Map ? Object.fromEntries(credential.config) : credential.config ?? {};
}

export function buildProviderOptions(credential, providerType) {
  const config = configOf(credential);
  // A demo credential has no real fields to unpack, and asking for the field
  // definition of a channel with no credential form would throw.
  if (config.demo) return { ...config, providerType };

  const definition = getProviderCredentialFields(providerType);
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
  // Checked before the class lookup, so a demo on a channel with no real
  // implementation still works — that's the entire point of demo mode.
  if (configOf(credential).demo) {
    return new DemoProvider({ providerType });
  }

  const ProviderClass = PROVIDER_CLASSES[providerType];
  if (!ProviderClass) {
    throw new Error(`No provider implementation for type: ${providerType}`);
  }
  return new ProviderClass(buildProviderOptions(credential, providerType));
}
