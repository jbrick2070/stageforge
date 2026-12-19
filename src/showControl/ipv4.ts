// Canonical IPv4 rule for show-control targets. Must match desktop/dmx-packets.cjs isValidIpv4 plus
// isReservedOrBroadcastIpv4 (parity is covered by tests/show-control-ipv4.test.mjs): no leading zeros,
// octets 0-255, first octet 1-223.
const IPV4_RE = /^(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})$/;

export function isCanonicalIpv4(value: string): boolean {
  if (!IPV4_RE.test(value)) return false;
  return value.split('.').every((part) => Number(part) <= 255);
}

export function isValidUnicastIpv4(value: string): boolean {
  if (!isCanonicalIpv4(value)) return false;
  const first = Number(value.split('.')[0]);
  return first !== 0 && first < 224;
}
