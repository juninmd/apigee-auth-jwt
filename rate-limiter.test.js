// @ts-check
const { RateLimiter } = require('./rate-limiter');

describe('RateLimiter', () => {
  let now;
  beforeEach(() => {
    now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  it('allows requests again as soon as the window has elapsed', () => {
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 100 });

    expect(limiter.tryConsume('h')).toBe(true);
    expect(limiter.tryConsume('h')).toBe(false);
    now += 100;
    expect(limiter.tryConsume('h')).toBe(true);
  });

  it('tells how long to wait, per key', () => {
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 100 });
    limiter.tryConsume('h');
    now += 30;
    expect(limiter.tryConsume('h')).toBe(false);
    expect(limiter.retryAfterMs('h')).toBe(70);
    expect(limiter.retryAfterMs('other')).toBe(0);
    now += 70;
    expect(limiter.retryAfterMs('h')).toBe(0);
  });

  it('forgets the keys whose window is over, and only those', () => {
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 100 });
    for (let i = 0; i < 1000; i += 1) limiter.tryConsume(`old-${i}`);
    now += 60;
    limiter.tryConsume('recent');
    now += 40;
    limiter.tryConsume('old-0'); // starts again, so it goes to the end

    expect([...limiter.hits.keys()]).toEqual(['recent', 'old-0']);
    expect(limiter.tryConsume('recent')).toBe(false);
  });

  it.each([0, -1, 1.5, NaN, '10', null])('rejects %p as a limit', (value) => {
    expect(() => new RateLimiter(/** @type {any} */({ maxRequests: value }))).toThrow('maxRequests must be a positive integer');
    expect(() => new RateLimiter(/** @type {any} */({ windowMs: value }))).toThrow('windowMs must be a positive integer');
  });
});
