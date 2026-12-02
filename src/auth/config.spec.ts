import { jwtSecret } from './config.js';

describe('jwtSecret', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('refuses to start in production without a strong secret', () => {
    process.env.NODE_ENV = 'production';
    for (const value of [undefined, '', 'cambia-esto-en-produccion', 'short']) {
      if (value === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = value;
      expect(() => jwtSecret()).toThrow(/JWT_SECRET/);
    }
  });

  it('accepts a long random secret in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'a'.repeat(64);
    expect(jwtSecret()).toBe('a'.repeat(64));
  });

  it('falls back to a stable random secret in development', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_SECRET;
    const first = jwtSecret();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(jwtSecret()).toBe(first);
  });
});
