import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';

/** Values shipped in .env.example / older defaults that must never sign real tokens. */
const KNOWN_PLACEHOLDERS = new Set([
  'cambia-esto-en-produccion',
  'proppilot-dev-secret-change-me',
]);
const MIN_LENGTH = 32;

export const isProduction = () => process.env.NODE_ENV === 'production';

let devSecret: string | undefined;

/**
 * Secret for signing access tokens. In production it must be set, long and
 * not a placeholder, or the API refuses to start. In development a random
 * per-process secret is used when none is set (access tokens are short-lived
 * and the refresh cookie re-issues them after a restart).
 */
export function jwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  const weak = !secret || KNOWN_PLACEHOLDERS.has(secret) || secret.length < MIN_LENGTH;
  if (!weak) return secret;
  if (isProduction()) {
    throw new Error(
      `JWT_SECRET must be set to a random value of at least ${MIN_LENGTH} characters in production ` +
        '(e.g. `openssl rand -hex 32`).',
    );
  }
  if (secret) return secret; // tests and local setups that chose their own value
  devSecret ??= randomBytes(32).toString('hex');
  new Logger('Auth').warn('JWT_SECRET is not set: using a random secret for this process.');
  return devSecret;
}

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_DAYS = 30;
export const ACCESS_COOKIE = 'pp_access';
export const REFRESH_COOKIE = 'pp_refresh';
/** Refresh cookie is only sent to the auth endpoints. */
export const REFRESH_COOKIE_PATH = '/api/auth';
/** Header the SPA adds to every request; cross-site forms cannot set it (CSRF guard). */
export const CSRF_HEADER = 'x-requested-with';

export const cookieSecure = () =>
  process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProduction();
