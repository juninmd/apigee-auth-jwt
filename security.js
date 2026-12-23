// @ts-check
const net = require('net');

const DEFAULT_MAX_REQUESTS = 10;
const DEFAULT_WINDOW_MS = 60 * 1000;

class RateLimiter {
  constructor(options = {}) {
    this.maxRequests = options.maxRequests || DEFAULT_MAX_REQUESTS;
    this.windowMs = options.windowMs || DEFAULT_WINDOW_MS;
    this.hits = new Map();
  }

  tryConsume(key) {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || now >= entry.resetAt) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    if (entry.count >= this.maxRequests) {
      return false;
    }
    entry.count += 1;
    return true;
  }

  reset() {
    this.hits.clear();
  }
}

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) {
    return false;
  }
  const [a, b] = parts;
  return a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

function splitIPv6Part(part) {
  if (!part) return [];
  const groups = part.split(':');
  if (!groups[groups.length - 1].includes('.')) return groups;
  const v4 = groups.pop().split('.').map(Number);
  if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  groups.push(((v4[0] << 8) | v4[1]).toString(16), ((v4[2] << 8) | v4[3]).toString(16));
  return groups;
}

function parseIPv6(host) {
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const head = splitIPv6Part(halves[0]);
  const tail = halves.length === 2 ? splitIPv6Part(halves[1]) : [];
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array(missing).fill('0'), ...tail].map((g) => parseInt(g, 16));
  return groups.some((g) => Number.isNaN(g)) ? null : groups;
}

function embeddedIPv4(groups) {
  const zero = (start, end) => groups.slice(start, end).every((n) => n === 0);
  const mapped = zero(0, 5) && groups[5] === 0xffff;
  const compatible = zero(0, 6);
  const translated = zero(0, 4) && groups[4] === 0xffff && groups[5] === 0;
  const nat64 = groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6);
  if (!mapped && !compatible && !translated && !nat64) return null;
  const high = groups[6];
  const low = groups[7];
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

function isInternalAddress(hostname) {
  if (typeof hostname !== 'string' || hostname.length === 0) {
    return false;
  }
  const host = hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }

  const version = net.isIP(host);
  if (version === 4) {
    return isPrivateIPv4(host);
  }
  if (version === 6) {
    const groups = parseIPv6(host);
    if (!groups) {
      return false;
    }
    const loopback = groups.slice(0, 7).every((n) => n === 0) && (groups[7] === 0 || groups[7] === 1);
    if (loopback) {
      return true;
    }
    const first = groups[0];
    // fc00::/7 (unique local) and fe80::/10 (link-local)
    if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) {
      return true;
    }
    const ipv4 = embeddedIPv4(groups);
    return ipv4 !== null && isPrivateIPv4(ipv4);
  }
  return false;
}

function validateCredentials(clientId, clientSecret) {
  if (typeof clientId !== 'string' || clientId.trim() === '') {
    throw new TypeError('clientId must be a non-empty string');
  }
  if (typeof clientSecret !== 'string' || clientSecret.trim() === '') {
    throw new TypeError('clientSecret must be a non-empty string');
  }
}

function validateHost(host) {
  if (typeof host !== 'string' || host.trim() === '') {
    throw new TypeError('host must be a non-empty string');
  }

  let url;
  try {
    url = new URL(host.trim());
  } catch {
    throw new TypeError('host must be a valid absolute URL (e.g. https://example.com)');
  }

  // client_secret travels in the POST body and the token comes back in the
  // response, so plain http would expose both on the network.
  if (url.protocol !== 'https:') {
    throw new TypeError('host must use the https protocol');
  }
  if (url.username || url.password) {
    throw new TypeError('host must not contain embedded credentials');
  }
  if (!url.hostname) {
    throw new TypeError('host must include a hostname');
  }
  if (isInternalAddress(url.hostname)) {
    throw new TypeError('host must not point to an internal or loopback address');
  }
}

function sanitizeError(error) {
  if (!(error instanceof Error)) {
    return new Error('Token request failed');
  }
  const safe = new Error(error.message);
  safe.name = error.name || 'Error';
  if (typeof error.code !== 'undefined') {
    safe.code = error.code;
  }
  if (error.response && typeof error.response.status === 'number') {
    safe.statusCode = error.response.status;
  }
  return safe;
}

module.exports = {
  RateLimiter,
  DEFAULT_MAX_REQUESTS,
  DEFAULT_WINDOW_MS,
  isInternalAddress,
  isPrivateIPv4,
  validateCredentials,
  validateHost,
  sanitizeError
};
