import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

export const ADMIN = { email: 'admin@proppilot.dev', password: 'proppilot' };
export const CSRF = { 'X-Requested-With': 'PropPilot' };

/**
 * Boots the full API against a fresh in-memory PGlite database loaded with the
 * demo seed (PGLITE_DIR=memory:// is set in vitest.config.e2e.ts), with the
 * same middleware as main.ts. Providers can be swapped, e.g. to replace
 * Claude with a fake.
 */
export async function createTestApp(overrides: [Type, unknown][] = []) {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const [token, value] of overrides) builder = builder.overrideProvider(token).useValue(value);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

/** Cookie-carrying client (like a browser) that sends the CSRF header. */
export function browser(app: NestExpressApplication) {
  const agent = request.agent(app.getHttpServer());
  return {
    agent,
    get: (url: string) => agent.get(url),
    post: (url: string) => agent.post(url).set(CSRF),
    patch: (url: string) => agent.patch(url).set(CSRF),
    delete: (url: string) => agent.delete(url).set(CSRF),
  };
}

/** A browser session logged in as `credentials` (the demo admin by default). */
export async function authed(app: NestExpressApplication, credentials = ADMIN) {
  const session = browser(app);
  await session.post('/api/auth/login').send(credentials).expect(201);
  return session;
}
