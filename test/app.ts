import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

export const ADMIN = { email: 'admin@proppilot.dev', password: 'proppilot' };

/**
 * Boots the full API against a fresh in-memory PGlite database loaded with the
 * demo seed (PGLITE_DIR=memory:// is set in vitest.config.e2e.ts). Providers
 * can be swapped, e.g. to replace Claude with a fake.
 */
export async function createTestApp(overrides: [Type, unknown][] = []) {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const [token, value] of overrides) builder = builder.overrideProvider(token).useValue(value);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  await app.init();
  return app;
}

export async function login(app: INestApplication) {
  const res = await request(app.getHttpServer()).post('/api/auth/login').send(ADMIN).expect(201);
  return res.body.token as string;
}

/** supertest agent bound to the app with the admin's bearer token. */
export async function authed(app: INestApplication) {
  const token = await login(app);
  const server = app.getHttpServer();
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  return {
    get: (url: string) => auth(request(server).get(url)),
    post: (url: string) => auth(request(server).post(url)),
    patch: (url: string) => auth(request(server).patch(url)),
    delete: (url: string) => auth(request(server).delete(url)),
  };
}
