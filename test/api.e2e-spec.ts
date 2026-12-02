import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { Client, Property, Visit } from '../src/db/schema.js';
import { ADMIN, authed, browser, createTestApp } from './app.js';

let app: NestExpressApplication;
let api: Awaited<ReturnType<typeof authed>>;

beforeAll(async () => {
  app = await createTestApp();
  api = await authed(app);
});
afterAll(() => app.close());

const titles = (items: Property[]) => items.map((p) => p.title);

describe('auth', () => {
  it('serves /health without a token and reports the AI as not configured', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body).toMatchObject({ ok: true, ai: false });
  });

  it('protects every other route', async () => {
    await request(app.getHttpServer()).get('/api/properties').expect(401);
    await request(app.getHttpServer()).get('/api/properties').set('Cookie', 'pp_access=nope').expect(401);
    // Bearer tokens are not accepted: the session lives in httpOnly cookies.
    await request(app.getHttpServer()).get('/api/properties').set('Authorization', 'Bearer nope').expect(401);
  });

  it('logs in with the demo admin (email is case-insensitive) and sets httpOnly cookies', async () => {
    const res = await browser(app)
      .post('/api/auth/login')
      .send({ ...ADMIN, email: ADMIN.email.toUpperCase() })
      .expect(201);
    expect(res.body.user).toMatchObject({ email: ADMIN.email, role: 'admin' });
    expect(res.body.token).toBeUndefined();
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies.find((c) => c.startsWith('pp_access='))).toMatch(/HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/);
    expect(cookies.find((c) => c.startsWith('pp_refresh='))).toMatch(/Path=\/api\/auth/);
  });

  it('rejects wrong credentials and malformed bodies', async () => {
    const anon = browser(app);
    await anon.post('/api/auth/login').send({ ...ADMIN, password: 'x' }).expect(401);
    await anon.post('/api/auth/login').send({ email: 'no' }).expect(400);
  });

  it('refuses state-changing requests without the CSRF header', async () => {
    await api.agent.post('/api/clients').send({ name: 'Sin cabecera' }).expect(403);
    await api.agent.delete('/api/properties/1').expect(403);
  });

  it('rotates the refresh token and revokes it on logout', async () => {
    const server = app.getHttpServer();
    const refreshCookie = (res: request.Response) =>
      (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('pp_refresh='))!.split(';')[0];
    const refresh = (cookie: string) =>
      request(server).post('/api/auth/refresh').set('X-Requested-With', 'PropPilot').set('Cookie', cookie);

    const login = await browser(app).post('/api/auth/login').send(ADMIN).expect(201);
    const first = refreshCookie(login);
    const rotated = await refresh(first).expect(200);
    expect(rotated.body.user.email).toBe(ADMIN.email);
    const second = refreshCookie(rotated);
    expect(second).not.toBe(first);

    // The old token no longer works once it has been used.
    await refresh(first).expect(401);

    await request(server).post('/api/auth/logout').set('X-Requested-With', 'PropPilot').set('Cookie', second).expect(204);
    await refresh(second).expect(401);
  });

  it('logout clears the session cookies', async () => {
    const session = await authed(app);
    await session.get('/api/auth/me').expect(200);
    await session.post('/api/auth/logout').expect(204);
    await session.get('/api/auth/me').expect(401);
  });

  it('adds security headers', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns the current agent on /auth/me', async () => {
    const res = await api.get('/api/auth/me').expect(200);
    expect(res.body.email).toBe(ADMIN.email);
  });
});

describe('properties', () => {
  it('lists the seeded portfolio', async () => {
    const res = await api.get('/api/properties').expect(200);
    expect(res.body.total).toBe(20);
    expect(res.body.items).toHaveLength(20);
  });

  it('filters by operation, city, price and bedrooms', async () => {
    const res = await api
      .get('/api/properties?operation=venta&cities=madrid&priceMax=700000&minBedrooms=3')
      .expect(200);
    expect(titles(res.body.items).sort()).toEqual(['Piso de obra nueva en Valdebebas', 'Piso luminoso junto al Retiro']);
  });

  it('requires every requested feature', async () => {
    const res = await api.get('/api/properties?features=piscina,terraza').expect(200);
    for (const p of res.body.items as Property[]) expect(p.features).toEqual(expect.arrayContaining(['piscina', 'terraza']));
    expect(res.body.total).toBe(4);
  });

  it('searches free text and sorts by price', async () => {
    const res = await api.get('/api/properties?q=malasaña').expect(200);
    expect(titles(res.body.items)).toEqual(['Loft industrial en Malasaña']);

    const sorted = await api.get('/api/properties?operation=venta&sort=price_asc&limit=3').expect(200);
    const prices = (sorted.body.items as Property[]).map((p) => p.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(sorted.body.total).toBeGreaterThan(3);
  });

  it('rejects invalid filters with 400', async () => {
    const res = await api.get('/api/properties?types=castillo').expect(400);
    expect(res.body.message).toBe('Datos no válidos');
  });

  it('creates, patches and deletes a property', async () => {
    const created = await api
      .post('/api/properties')
      .send({
        title: 'Piso de prueba',
        type: 'piso',
        operation: 'venta',
        price: 210000,
        area: 70,
        city: 'Zaragoza',
        features: ['ascensor'],
        images: ['https://example.com/1.jpg'],
      })
      .expect(201);
    const p = created.body as Property;
    expect(p.reference).toMatch(/^PP-\d+$/);
    expect(p.status).toBe('borrador');

    // A status change must leave everything else (images, features...) intact.
    const patched = await api.patch(`/api/properties/${p.id}`).send({ status: 'disponible' }).expect(200);
    expect(patched.body).toMatchObject({
      status: 'disponible',
      features: ['ascensor'],
      images: ['https://example.com/1.jpg'],
      price: 210000,
    });

    const locations = await api.get('/api/properties/locations').expect(200);
    expect(locations.body).toContainEqual({ city: 'Zaragoza', districts: [] });

    await api.delete(`/api/properties/${p.id}`).expect(204);
    await api.get(`/api/properties/${p.id}`).expect(404);
    await api.delete(`/api/properties/${p.id}`).expect(404);
  });

  it('returns the detail with owner and visits', async () => {
    const list = await api.get('/api/properties?q=Chamberí').expect(200);
    const res = await api.get(`/api/properties/${list.body.items[0].id}`).expect(200);
    expect(res.body.owner).toMatchObject({ type: 'propietario' });
    expect(res.body.visits[0].client.name).toBe('Lucía Fernández');
  });

  it('ranks the best-fitting clients for a property', async () => {
    const list = await api.get('/api/properties?q=Gràcia').expect(200);
    const res = await api.get(`/api/properties/${list.body.items[0].id}/matches`).expect(200);
    expect(res.body[0].client.name).toBe('Marc Puig');
    const scores = (res.body as { score: number }[]).map((m) => m.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(Math.min(...scores)).toBeGreaterThanOrEqual(40);
  });
});

describe('clients', () => {
  const lucia = async () => {
    const res = await api.get('/api/clients?q=Lucía').expect(200);
    return res.body.items[0] as Client;
  };

  it('filters by pipeline status', async () => {
    const res = await api.get('/api/clients?statuses=negociando').expect(200);
    const items = res.body.items as Client[];
    expect(items.map((c) => c.name)).toContain('James Whitfield');
    expect(items.every((c) => c.status === 'negociando')).toBe(true);
    expect(res.body.total).toBe(items.length);
  });

  it('paginates', async () => {
    const all = await api.get('/api/clients').expect(200);
    const page = await api.get('/api/clients?limit=2&offset=1').expect(200);
    expect(page.body.total).toBe(all.body.total);
    expect((page.body.items as Client[]).map((c) => c.id)).toEqual(
      (all.body.items as Client[]).slice(1, 3).map((c) => c.id),
    );
  });

  it('matches search text literally (LIKE wildcards are escaped)', async () => {
    // `%` only matches notes that really contain a percent sign ("70 %"), not everyone.
    const all = (await api.get('/api/clients').expect(200)).body.total;
    const percent = (await api.get('/api/clients?q=%25').expect(200)).body.total;
    expect(percent).toBe(2);
    expect(percent).toBeLessThan(all);
    expect((await api.get('/api/clients?q=Luc_a').expect(200)).body.total).toBe(0);
    expect((await api.get('/api/clients?q=Lucía').expect(200)).body.total).toBeGreaterThan(0);
    expect((await api.get('/api/properties?cities=m_drid').expect(200)).body.total).toBe(0);
  });

  it('moving a client in the pipeline keeps their preferences', async () => {
    const before = await lucia();
    await api.patch(`/api/clients/${before.id}`).send({ status: 'negociando' }).expect(200);
    const after = (await api.get(`/api/clients/${before.id}`).expect(200)).body as Client;
    expect(after.status).toBe('negociando');
    expect(after.type).toBe(before.type);
    expect(after.preferences).toEqual(before.preferences);
    await api.patch(`/api/clients/${before.id}`).send({ status: before.status }).expect(200);
  });

  it('suggests properties that fit the client', async () => {
    const res = await api.get(`/api/clients/${(await lucia()).id}/matches`).expect(200);
    const items = res.body as { property: Property; score: number }[];
    expect(items.length).toBeGreaterThan(0);
    for (const m of items) {
      expect(m.property.operation).toBe('venta');
      expect(['disponible', 'reservado']).toContain(m.property.status);
    }
  });

  it('creates and deletes a client', async () => {
    const created = await api.post('/api/clients').send({ name: 'Cliente Test', budgetMax: '300000' }).expect(201);
    expect(created.body).toMatchObject({ status: 'nuevo', type: 'comprador', budgetMax: 300000 });
    await api.delete(`/api/clients/${created.body.id}`).expect(204);
    await api.get(`/api/clients/${created.body.id}`).expect(404);
  });
});

describe('visits', () => {
  it('lists visits in a date range in chronological order', async () => {
    const from = new Date(Date.now() - 2 * 86400000).toISOString();
    const res = await api.get(`/api/visits?from=${from}`).expect(200);
    const dates = (res.body as Visit[]).map((v) => Date.parse(v.scheduledAt as unknown as string));
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
    expect(Math.min(...dates)).toBeGreaterThanOrEqual(Date.parse(from));
  });

  it('schedules, closes and removes a visit', async () => {
    const [property] = (await api.get('/api/properties?limit=1').expect(200)).body.items as Property[];
    const [client] = (await api.get('/api/clients').expect(200)).body.items as Client[];
    const created = await api
      .post('/api/visits')
      .send({ propertyId: property.id, clientId: client.id, scheduledAt: '2030-01-15T10:00:00Z', durationMin: 60 })
      .expect(201);
    expect(created.body).toMatchObject({ status: 'programada', durationMin: 60 });

    const closed = await api
      .patch(`/api/visits/${created.body.id}`)
      .send({ status: 'realizada', feedback: 'Muy interesados' })
      .expect(200);
    expect(closed.body).toMatchObject({ status: 'realizada', durationMin: 60, feedback: 'Muy interesados' });

    await api.delete(`/api/visits/${created.body.id}`).expect(204);
  });

  it('validates the visit duration', async () => {
    await api.post('/api/visits').send({ propertyId: 1, clientId: 1, scheduledAt: '2030-01-15T10:00:00Z', durationMin: 5 }).expect(400);
  });
});

describe('dashboard and meta', () => {
  it('aggregates portfolio KPIs', async () => {
    const res = await api.get('/api/dashboard').expect(200);
    const byStatus = res.body.propertiesByStatus as { status: string; total: number }[];
    expect(byStatus.reduce((n, s) => n + s.total, 0)).toBe(20);
    expect(res.body.kpis.activeListings).toBe(byStatus.find((s) => s.status === 'disponible')?.total);
    expect(res.body.kpis.portfolioSaleValue).toBeGreaterThan(0);
    expect(res.body.clientPipeline).toEqual(expect.any(Array));
  });

  it('exposes the enums used by the forms', async () => {
    const res = await api.get('/api/meta').expect(200);
    expect(res.body.propertyTypes).toContain('atico');
    expect(res.body.clientStatuses).toContain('negociando');
  });
});

describe('English (X-Lang: en)', () => {
  it('answers errors in English', async () => {
    const res = await api.get('/api/properties/999999').set('X-Lang', 'en').expect(404);
    expect(res.body.message).toBe('Property not found');
    const bad = await api.get('/api/properties?types=castillo').set('X-Lang', 'en').expect(400);
    expect(bad.body.message).toBe('Invalid data');
    const login = await browser(app)
      .post('/api/auth/login')
      .set('X-Lang', 'en')
      .send({ ...ADMIN, password: 'x' })
      .expect(401);
    expect(login.body.message).toBe('Invalid email or password');
  });

  it('keeps Spanish as the default', async () => {
    const res = await api.get('/api/properties/999999').expect(404);
    expect(res.body.message).toBe('Inmueble no encontrado');
  });

  it('explains matches in English', async () => {
    const list = await api.get('/api/properties?q=Gràcia').expect(200);
    const res = await api.get(`/api/properties/${list.body.items[0].id}/matches`).set('X-Lang', 'en').expect(200);
    expect(res.body[0].reasons).toContain('Preferred area (Gràcia)');
    expect(res.body[0].reasons.join(' ')).not.toMatch(/Zona|Tiene|presupuesto/);
  });

  it('tells the user how to configure the AI in English', async () => {
    const res = await api.post('/api/ai/search').set('X-Lang', 'en').send({ query: 'penthouse in Madrid' }).expect(503);
    expect(res.body.message).toBe('AI is not configured: set ANTHROPIC_API_KEY in backend/.env');
  });
});

describe('AI without an API key', () => {
  it.each([
    ['/api/ai/search', { query: 'ático en Madrid' }],
    ['/api/ai/briefing', {}],
    ['/api/ai/extract-property', { text: 'Piso de 3 habitaciones en Valencia por 250.000 €' }],
  ])('%s answers 503 with a setup hint', async (url, body) => {
    const res = await api.post(url).send(body).expect(503);
    expect(res.body.message).toMatch(/ANTHROPIC_API_KEY/);
  });

  it('copilot chat fails before opening the event stream', async () => {
    const res = await api.post('/api/ai/copilot/chat').send({ message: 'hola' }).expect(503);
    expect(res.headers['content-type']).toMatch(/json/);
  });

  it('still validates AI request bodies', async () => {
    await api.post('/api/ai/search').send({ query: 'a' }).expect(400);
  });
});
