import type { NestExpressApplication } from '@nestjs/platform-express';
import { CopilotTools } from '../src/ai/copilot/copilot.tools.js';
import type { AuthUser } from '../src/auth/auth.guard.js';
import { ClientsService } from '../src/clients/clients.service.js';
import { PropertiesService } from '../src/properties/properties.service.js';
import { createTestApp } from './app.js';

let app: NestExpressApplication;
let tools: CopilotTools;
let clients: ClientsService;
let properties: PropertiesService;
const agent: AuthUser = { id: 1, email: 'admin@proppilot.dev', name: 'Admin', role: 'admin' };

beforeAll(async () => {
  app = await createTestApp();
  tools = app.get(CopilotTools);
  clients = app.get(ClientsService);
  properties = app.get(PropertiesService);
});
afterAll(() => app.close());

const clientByName = async (name: string) => (await clients.list({ q: name })).items[0];
const propertyByText = async (q: string) => (await properties.list({ q })).items[0];

describe('tool definitions', () => {
  it('exposes every tool as a streamed JSON schema without $schema', () => {
    const defs = tools.definitions();
    expect(defs.map((d) => d.name)).toEqual([
      'search_properties',
      'get_property',
      'search_clients',
      'get_client',
      'find_matches',
      'list_visits',
      'schedule_visit',
      'update_client',
      'update_property',
      'portfolio_stats',
    ]);
    for (const d of defs) {
      expect(d.eager_input_streaming).toBe(true);
      expect(d.input_schema.type).toBe('object');
      expect(d.input_schema).not.toHaveProperty('$schema');
    }
  });
});

describe('tool execution', () => {
  it('rejects unknown tools and invalid input without throwing', async () => {
    expect(await tools.execute('drop_database', {}, agent)).toMatchObject({ isError: true });
    const bad = await tools.execute('search_properties', { priceMax: 'mucho' }, agent);
    expect(bad).toMatchObject({ isError: true, result: expect.stringContaining('Parámetros no válidos') });
  });

  it('turns service errors into error results', async () => {
    expect(await tools.execute('get_property', { id: 999_999 }, agent)).toEqual({
      result: 'Inmueble no encontrado',
      isError: true,
    });
    expect(await tools.execute('find_matches', {}, agent)).toMatchObject({ isError: true });
  });

  it('search_properties returns prompt data and property cards', async () => {
    const out = await tools.execute('search_properties', { cities: ['Barcelona'], operation: 'alquiler' }, agent);
    const result = out.result as { total: number; items: { ciudad: string; descripcion?: string }[] };
    expect(result.total).toBe(2);
    expect(result.items.every((p) => p.ciudad === 'Barcelona' && p.descripcion === undefined)).toBe(true);
    expect(out.ui).toMatchObject({ kind: 'properties', items: expect.any(Array) });
  });

  it('find_matches by client scores properties', async () => {
    const marc = await clientByName('Marc');
    const out = await tools.execute('find_matches', { clientId: marc.id }, agent);
    expect(out.ui?.kind).toBe('properties');
    const items = (out.ui as { items: { title: string; score: number }[] }).items;
    expect(items[0].title).toBe('Dúplex moderno en Gràcia');
    expect(items[0].score).toBeGreaterThanOrEqual(80);
  });

  it('schedule_visit books the visit and moves the client to "visitando"', async () => {
    const sofia = await clientByName('Sofía');
    const loft = await propertyByText('Malasaña');
    const out = await tools.execute(
      'schedule_visit',
      { propertyId: loft.id, clientId: sofia.id, scheduledAt: '2030-03-04T17:00:00+01:00' },
      agent,
    );
    expect(out).toMatchObject({
      result: { ok: true },
      ui: { kind: 'visit', visit: { propertyId: loft.id, clientId: sofia.id, scheduledAt: '2030-03-04T16:00:00.000Z' } },
    });
    const updated = await clients.get(sofia.id);
    expect(updated.status).toBe('visitando');
    expect(updated.visits.some((v) => v.property.id === loft.id && v.durationMin === 45)).toBe(true);
  });

  it('schedule_visit refuses bad dates and unknown records', async () => {
    const out = await tools.execute('schedule_visit', { propertyId: 1, clientId: 1, scheduledAt: 'mañana' }, agent);
    expect(out).toEqual({ result: 'Fecha no válida', isError: true });
    const missing = await tools.execute(
      'schedule_visit',
      { propertyId: 999_999, clientId: 1, scheduledAt: '2030-01-01T10:00:00Z' },
      agent,
    );
    expect(missing.isError).toBe(true);
  });

  it('update_client appends dated notes without losing the existing ones', async () => {
    const james = await clientByName('James');
    await tools.execute('update_client', { id: james.id, note: 'Pide dossier fiscal' }, agent);
    const updated = await clients.get(james.id);
    expect(updated.notes?.startsWith(james.notes ?? '')).toBe(true);
    expect(updated.notes).toMatch(/\[\d{1,2}\/\d{1,2}\/\d{4}\] Pide dossier fiscal$/);
    expect(updated.status).toBe(james.status);
  });

  it('update_property changes only status and price', async () => {
    const ruzafa = await propertyByText('Ruzafa');
    const out = await tools.execute('update_property', { id: ruzafa.id, price: 299_000 }, agent);
    expect(out.result).toEqual({ ok: true, estado: ruzafa.status, precio: 299_000 });
    const updated = await properties.get(ruzafa.id);
    expect(updated.features).toEqual(ruzafa.features);
    expect(updated.images).toEqual(ruzafa.images);
  });

  it('portfolio_stats returns KPI cards', async () => {
    const out = await tools.execute('portfolio_stats', {}, agent);
    expect(out.ui).toMatchObject({ kind: 'stats', kpis: { activeListings: expect.any(Number) } });
  });
});
