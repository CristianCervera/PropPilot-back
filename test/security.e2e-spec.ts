import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { ClaudeService } from '../src/ai/claude.service.js';
import { hashPassword } from '../src/auth/password.js';
import { UPLOADS_DIR } from '../src/common/uploads.js';
import { DB, type Db } from '../src/db/database.js';
import { agents, conversations, type Property } from '../src/db/schema.js';
import { ADMIN, authed, browser, createTestApp } from './app.js';

// Low limits for this file only (read when the modules load).
vi.hoisted(() => {
  process.env.LOGIN_RATE_LIMIT = '3';
  process.env.AI_RATE_LIMIT = '2';
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const AGENT = { email: 'agente@proppilot.dev', password: 'agente-pass' };

let app: NestExpressApplication;
let admin: Awaited<ReturnType<typeof authed>>;
let agent: Awaited<ReturnType<typeof authed>>;
let db: Db;
let agentId: number;

beforeAll(async () => {
  // The AI "is configured" but never called: the lock check comes first.
  app = await createTestApp([[ClaudeService, { api: {}, toHttp: (e: unknown) => e }]]);
  db = app.get(DB);
  const [row] = await db
    .insert(agents)
    .values({ name: 'Agente', email: AGENT.email, passwordHash: await hashPassword(AGENT.password), role: 'agent' })
    .returning();
  agentId = row.id;
  admin = await authed(app);
  agent = await authed(app, AGENT);
});
afterAll(() => app.close());

const newProperty = async (session: typeof admin) =>
  (
    await session
      .post('/api/properties')
      .send({ title: 'Piso seguridad', type: 'piso', operation: 'venta', price: 100000, area: 50, city: 'Teruel' })
      .expect(201)
  ).body as Property;

const uploadFiles = () => new Set(readdirSync(UPLOADS_DIR));

describe('image uploads', () => {
  it('stores real images under a generated name with the detected extension', async () => {
    const p = await newProperty(admin);
    const res = await admin
      .post(`/api/properties/${p.id}/images`)
      .attach('images', PNG, { filename: 'photo.html', contentType: 'image/png' })
      .expect(201);
    const [url] = res.body.images as string[];
    expect(url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);

    const served = await request(app.getHttpServer()).get(url).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.headers['content-security-policy']).toMatch(/sandbox/);

    // Deleting the property removes its files from disk.
    await admin.delete(`/api/properties/${p.id}`).expect(204);
    expect(existsSync(path.join(UPLOADS_DIR, path.basename(url)))).toBe(false);
  });

  it('rejects HTML disguised as an image without writing anything', async () => {
    const p = await newProperty(admin);
    const before = uploadFiles();
    await admin
      .post(`/api/properties/${p.id}/images`)
      .attach('images', Buffer.from('<script>alert(document.cookie)</script>'), {
        filename: 'x.html',
        contentType: 'image/png',
      })
      .expect(400);
    expect(uploadFiles()).toEqual(before);
    expect((await admin.get(`/api/properties/${p.id}`).expect(200)).body.images).toEqual([]);
  });

  it('does not write files for a property that does not exist', async () => {
    const before = uploadFiles();
    await admin
      .post('/api/properties/999999/images')
      .attach('images', PNG, { filename: 'a.png', contentType: 'image/png' })
      .expect(404);
    expect(uploadFiles()).toEqual(before);
  });

  it('removes files dropped from the gallery', async () => {
    const p = await newProperty(admin);
    const res = await admin
      .post(`/api/properties/${p.id}/images`)
      .attach('images', PNG, { filename: 'a.png', contentType: 'image/png' })
      .attach('images', PNG, { filename: 'b.png', contentType: 'image/png' })
      .expect(201);
    const [keep, drop] = res.body.images as string[];
    await admin.patch(`/api/properties/${p.id}`).send({ images: [keep] }).expect(200);
    expect(existsSync(path.join(UPLOADS_DIR, path.basename(drop)))).toBe(false);
    expect(existsSync(path.join(UPLOADS_DIR, path.basename(keep)))).toBe(true);
    await admin.delete(`/api/properties/${p.id}`).expect(204);
  });

  it('only accepts uploaded files or https URLs as image references', async () => {
    const p = await newProperty(admin);
    for (const images of [['javascript:alert(1)'], ['/uploads/../../.env'], ['http://insecure/a.png']]) {
      await admin.patch(`/api/properties/${p.id}`).send({ images }).expect(400);
    }
  });
});

describe('permissions', () => {
  it('agents cannot delete records assigned to someone else', async () => {
    const p = await newProperty(admin);
    const res = await agent.delete(`/api/properties/${p.id}`).expect(403);
    expect(res.body.message).toMatch(/administrador|admin/);
    const client = (await admin.post('/api/clients').send({ name: 'Del admin' }).expect(201)).body;
    await agent.delete(`/api/clients/${client.id}`).expect(403);
  });

  it('agents can delete their own records and admins anything', async () => {
    const mine = await newProperty(agent);
    expect(mine.agentId).toBe(agentId);
    await agent.delete(`/api/properties/${mine.id}`).expect(204);
    const theirs = await newProperty(agent);
    await admin.delete(`/api/properties/${theirs.id}`).expect(204);
  });
});

describe('concurrent copilot turns', () => {
  it('answers 409 while another turn holds the conversation', async () => {
    const [conv] = await db
      .insert(conversations)
      .values({ agentId: 1, title: 'ocupada', busyUntil: new Date(Date.now() + 60_000) })
      .returning();
    const res = await admin.post('/api/ai/copilot/chat').send({ conversationId: conv.id, message: 'hola' }).expect(409);
    expect(res.headers['content-type']).toMatch(/json/);
  });
});

describe('rate limits', () => {
  it('limits the AI endpoints per agent', async () => {
    // AI_RATE_LIMIT=2 (the 409 above already used one call this minute).
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await agent.post('/api/ai/search').send({ query: 'xx' })).status);
    }
    expect(statuses).toContain(429);
  });

  it('limits login attempts per IP', async () => {
    const anon = browser(app);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await anon.post('/api/auth/login').send({ ...ADMIN, password: 'wrong' })).status);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});
