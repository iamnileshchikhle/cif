import { getTemplateCapabilities } from './template-capabilities.js';

const NAME_PATTERN = /^[a-z0-9_]+$/;
const VARIABLE_PATTERN = /\{\{\s*(\d+)\s*\}\}/g;

// Meta numbers body placeholders {{1}}, {{2}}, … and requires an example
// value for each one at submission time (example.body_text) — without it,
// template submission is rejected outright. This is also what a Compose
// screen needs later to know how many "fill in the blank" fields to render.
export function extractVariableNumbers(body) {
  const numbers = new Set();
  for (const match of (body || '').matchAll(VARIABLE_PATTERN)) {
    numbers.add(Number(match[1]));
  }
  return [...numbers].sort((a, b) => a - b);
}

export function validateTemplatePayload(providerType, payload = {}) {
  const capabilities = getTemplateCapabilities(providerType);
  const errors = [];

  if (!payload.name) {
    errors.push('name is required');
  } else if (capabilities.requiresApproval && !NAME_PATTERN.test(payload.name)) {
    errors.push('name must contain only lowercase letters, numbers, and underscores (Meta requirement)');
  }

  if (capabilities.fields.includes('language') && !payload.language) {
    errors.push('language is required for this provider type');
  }

  if (capabilities.fields.includes('category')) {
    if (!payload.category) {
      errors.push('category is required for this provider type');
    } else if (!capabilities.categoryOptions.includes(payload.category)) {
      errors.push(`category must be one of: ${capabilities.categoryOptions.join(', ')}`);
    }
  }

  if (capabilities.fields.includes('subject') && !payload.subject) {
    errors.push('subject is required for this provider type');
  }

  if (capabilities.bodyMaxLength && payload.body && payload.body.length > capabilities.bodyMaxLength) {
    errors.push(`body should be ${capabilities.bodyMaxLength} characters or fewer for this provider type`);
  }

  return errors;
}

export function assertValidForSubmission(providerType, payload = {}) {
  const capabilities = getTemplateCapabilities(providerType);

  if (!capabilities.requiresApproval) {
    throw new Error(`${capabilities.label} templates don't go through an approval process`);
  }

  const errors = validateTemplatePayload(providerType, payload);
  if (!payload.body) {
    errors.push('body is required before submitting for approval');
  }

  const variables = extractVariableNumbers(payload.body);
  const exampleValues = payload.exampleValues ?? [];
  if (variables.length > 0 && exampleValues.filter(Boolean).length < variables.length) {
    errors.push(
      `body uses ${variables.length} variable${variables.length === 1 ? '' : 's'} (${variables
        .map((n) => `{{${n}}}`)
        .join(', ')}) — Meta requires an example value for each one before submission`
    );
  }

  if (errors.length > 0) {
    throw new Error(`Template is not valid for submission: ${errors.join('; ')}`);
  }
}
