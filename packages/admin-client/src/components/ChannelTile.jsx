import { CONNECTORS } from 'cif/connector-registry';

// A channel's face: a tinted monogram rather than a logo file. Shared so the
// Channels screen and the Inbox can never disagree about what Instagram looks
// like — the tint comes from the same registry the server reads.

export function brandOf(channel) {
  const connector = CONNECTORS[channel];
  return {
    mono: connector?.mono ?? String(channel ?? '?').slice(0, 2).toUpperCase(),
    tint: connector?.tint ?? '#6b6f7a',
    label: connector?.label ?? channel
  };
}

export function ChannelTile({ channel, size = '', title }) {
  const { mono, tint, label } = brandOf(channel);
  return (
    <span className={`tile ${size}`.trim()} style={{ background: tint }} title={title ?? label} aria-hidden="true">
      {mono}
    </span>
  );
}
