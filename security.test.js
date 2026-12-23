// @ts-check
const { isInternalAddress, validateHost, RateLimiter } = require('./security');

const hostnameOf = (url) => new URL(url).hostname;

describe('isInternalAddress', () => {
  it.each([
    'http://localhost/',
    'http://127.0.0.1/',
    'http://10.0.0.5/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://169.254.169.254/',
    'http://100.64.0.1/',
    'http://[::1]/',
    'http://[fc00::1]/',
    'http://[fd12:3456::1]/',
    'http://[fe80::1]/',
    'http://[febf::1]/',
    // the URL parser rewrites these to the hex form (::ffff:7f00:1)
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[::127.0.0.1]/',
    'http://[::ffff:0:127.0.0.1]/',
    'http://[64:ff9b::127.0.0.1]/',
  ])('flags %s as internal', (url) => {
    expect(isInternalAddress(hostnameOf(url))).toBe(true);
  });

  it.each([
    'https://example.com/',
    'http://8.8.8.8/',
    'http://100.128.0.1/',
    'http://[2001:4860:4860::8888]/',
    'http://[fec0::1]/',
    'http://[::ffff:8.8.8.8]/',
    'http://[64:ff9b::8.8.8.8]/',
  ])('allows %s', (url) => {
    expect(isInternalAddress(hostnameOf(url))).toBe(false);
  });
});

describe('isInternalAddress dotted forms', () => {
  it.each(['::ffff:127.0.0.1', '::127.0.0.1', '64:ff9b::10.0.0.1'])('flags %s', (host) => {
    expect(isInternalAddress(host)).toBe(true);
  });

  it.each(['::ffff:8.8.8.8', '64:ff9b::8.8.8.8'])('allows %s', (host) => {
    expect(isInternalAddress(host)).toBe(false);
  });
});

describe('validateHost', () => {
  it('rejects an IPv4-mapped IPv6 loopback host (SSRF)', () => {
    expect(() => validateHost('https://[::ffff:127.0.0.1]/')).toThrow(/internal or loopback/);
  });

  it('rejects a unique-local IPv6 host', () => {
    expect(() => validateHost('https://[fd00::1]')).toThrow(/internal or loopback/);
  });

  it('accepts a public https host', () => {
    expect(() => validateHost('https://example.com')).not.toThrow();
  });

  it.each([
    'http://api.example.com',
    'HTTP://api.example.com/',
    ' http://8.8.8.8 ',
  ])('rejects plain http host %s (credentials would travel in clear text)', (host) => {
    expect(() => validateHost(host)).toThrow(TypeError);
    expect(() => validateHost(host)).toThrow(/https/);
  });

  it.each(['ftp://example.com', 'ws://example.com', 'file:///etc/passwd'])('rejects non-https protocol %s', (host) => {
    expect(() => validateHost(host)).toThrow('host must use the https protocol');
  });
});

describe('RateLimiter window', () => {
  afterEach(() => jest.restoreAllMocks());

  it('allows requests again as soon as the window has elapsed', () => {
    let now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 100 });

    expect(limiter.tryConsume('h')).toBe(true);
    expect(limiter.tryConsume('h')).toBe(false);
    now += 100;
    expect(limiter.tryConsume('h')).toBe(true);
  });
});
