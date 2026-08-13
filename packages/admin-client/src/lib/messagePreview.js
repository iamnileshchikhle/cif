// Builds the one-line preview shown per row on the Messages screen.
//
// Message payloads arrive from two directions with different shapes: outbound
// ones we constructed ourselves, and inbound ones stored exactly as the
// provider sent them. Anything that isn't already a string is unsafe to put in
// JSX — React throws on an object child and unmounts the entire app, so a
// single odd row blanks the whole console rather than just itself.

export function asText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  // Inbound WhatsApp keeps Meta's own shape, where a text message is { body }.
  if (value && typeof value === 'object' && typeof value.body === 'string') return value.body;
  return null;
}

export function summarize(message) {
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
