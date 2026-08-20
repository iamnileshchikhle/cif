// A one-line preview of a message, for a table row or a conversation list.
//
// Payloads arrive from two directions with different shapes: outbound ones we
// constructed, and inbound ones stored exactly as the provider sent them.
// Anything that isn't already a string is unsafe to render — React throws on an
// object child and unmounts the whole app, so a single odd row can blank a
// console. This guarantees a string, whatever a provider decides to send.

export function asText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  // Inbound WhatsApp keeps Meta's own shape, where a text message is { body }.
  if (value && typeof value === 'object' && typeof value.body === 'string') return value.body;
  return null;
}

export function summarizeMessage(message) {
  const payload = message?.payload ?? {};

  return (
    asText(payload.text) ??
    (typeof payload.template?.name === 'string' ? `template: ${payload.template.name}` : null) ??
    asText(payload.caption) ??
    asText(payload.link) ??
    asText(payload.subject) ??
    asText(message?.type) ??
    'message'
  );
}
