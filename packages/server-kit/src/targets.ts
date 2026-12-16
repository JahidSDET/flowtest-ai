import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Names cloud providers use for their instance metadata service. */
const METADATA_HOSTS = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'instance-data.ec2.internal',
]);

/** Turns any IPv4-mapped IPv6 form (::ffff:1.2.3.4 or ::ffff:7f00:1) into dotted IPv4, else undefined. */
function mappedV4(ip: string): string | undefined {
  const x = ip.toLowerCase();
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x)?.[1];
  if (dotted) return dotted;
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
  if (!hex) return undefined;
  const hi = parseInt(hex[1]!, 16);
  const lo = parseInt(hex[2]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

function v4Parts(ip: string): [number, number, number, number] | undefined {
  const v4 = mappedV4(ip) ?? (isIP(ip) === 4 ? ip : undefined);
  if (!v4) return undefined;
  return v4.split('.').map(Number) as [number, number, number, number];
}

/** Link-local space (169.254.x.x, fe80::) and the cloud metadata addresses. Nothing legitimate is tested there. */
export function isMetadataAddress(ip: string): boolean {
  const p = v4Parts(ip);
  if (p) return p[0] === 169 && p[1] === 254;
  const x = ip.toLowerCase();
  return x.startsWith('fe80') || x.startsWith('fd00:ec2:');
}

/** True for addresses on the machine itself or a private, shared or reserved network. */
export function isPrivateAddress(ip: string): boolean {
  const p = v4Parts(ip);
  if (p) {
    const [a, b] = p;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && p[2] === 0) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const x = ip.toLowerCase();
  return (
    x === '::1' ||
    x === '::' ||
    x.startsWith('fc') ||
    x.startsWith('fd') ||
    x.startsWith('fe80') ||
    x.startsWith('ff')
  );
}

export type TargetPolicy = {
  /** Refuse loopback and private networks too (turn on for shared, hosted installs). */
  blockPrivate: boolean;
  /** Host names that may always be used, even on a private network. Cloud metadata stays blocked. */
  allowHosts?: string[];
  /** Look up the name and check every address. Off for form validation, where the name may not resolve yet. */
  resolve?: boolean;
};

export type TargetCheck = { ok: true } | { ok: false; reason: string };

const hostAllowed = (host: string, list: string[] = []) =>
  list.some((h) => host === h || host.endsWith(`.${h}`));

/**
 * Decides whether a test may reach this address. Only http and https, no embedded passwords,
 * never the cloud metadata service, and (when asked) never a private network.
 * Callers must check again after a redirect, and look the name up again when they connect.
 */
export async function checkTarget(raw: string, policy: TargetPolicy): Promise<TargetCheck> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {
      ok: false,
      reason: 'That is not a full web address. Start it with http:// or https://.',
    };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return { ok: false, reason: 'Only http:// and https:// addresses can be tested.' };
  if (url.username || url.password)
    return {
      ok: false,
      reason: 'Remove the user name and password from the address. Use a secret variable instead.',
    };
  const host = url.hostname
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (METADATA_HOSTS.has(host))
    return {
      ok: false,
      reason: 'That address is a cloud metadata service, which cannot be tested.',
    };

  let addrs: string[];
  if (isIP(host)) addrs = [host];
  else if (policy.resolve === false) addrs = [];
  else {
    try {
      addrs = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      return { ok: false, reason: `The address ${host} could not be found. Check the spelling.` };
    }
  }
  if (addrs.some(isMetadataAddress))
    return {
      ok: false,
      reason:
        'That address is in a link-local range used by cloud metadata, which cannot be tested.',
    };
  if (policy.blockPrivate && !hostAllowed(host, policy.allowHosts)) {
    if (host === 'localhost' || host.endsWith('.localhost') || addrs.some(isPrivateAddress))
      return {
        ok: false,
        reason:
          'That address is on a private network or this machine, which this install blocks. Ask whoever runs it to add the host to TARGET_ALLOW_HOSTS.',
      };
  }
  return { ok: true };
}

/**
 * A function for the test runner: null means the address is allowed, otherwise the reason.
 * Answers for a host are remembered for a short time so a page with many requests is not slowed down.
 */
export function targetGuard(policy: TargetPolicy, ttlMs = 60_000) {
  const seen = new Map<string, { until: number; reason: string | null }>();
  return async (raw: string): Promise<string | null> => {
    let key: string;
    try {
      key = new URL(raw).origin;
    } catch {
      key = raw;
    }
    const hit = seen.get(key);
    if (hit && hit.until > Date.now()) return hit.reason;
    const r = await checkTarget(raw, policy);
    const reason = r.ok ? null : r.reason;
    if (seen.size > 500) seen.clear();
    seen.set(key, { until: Date.now() + ttlMs, reason });
    return reason;
  };
}
