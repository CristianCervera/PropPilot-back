import type { Client, Property } from '../db/schema.js';
import { isAvailable, isSeeking, scoreMatch } from './matching.js';

const property = (p: Partial<Property> = {}) =>
  ({
    id: 1,
    type: 'piso',
    operation: 'venta',
    status: 'disponible',
    price: 300_000,
    area: 90,
    bedrooms: 3,
    bathrooms: 2,
    city: 'Madrid',
    district: 'Chamberí',
    features: ['ascensor', 'terraza'],
    ...p,
  }) as Property;

const client = (c: Partial<Client> = {}) =>
  ({
    id: 1,
    type: 'comprador',
    status: 'cualificado',
    budgetMin: null,
    budgetMax: null,
    preferences: {},
    ...c,
  }) as Client;

describe('scoreMatch', () => {
  it('discards a property with a different operation', () => {
    const m = scoreMatch(client({ preferences: { operation: 'alquiler' } }), property());
    expect(m).toEqual({ score: 0, reasons: [], mismatches: ['Operación distinta'] });
  });

  it('scores 100 when every preference is met', () => {
    const m = scoreMatch(
      client({
        budgetMin: 250_000,
        budgetMax: 320_000,
        preferences: {
          operation: 'venta',
          types: ['piso'],
          cities: ['Madrid'],
          minBedrooms: 3,
          minArea: 80,
          features: ['terraza'],
        },
      }),
      property(),
    );
    expect(m.score).toBe(100);
    expect(m.mismatches).toEqual([]);
    expect(m.reasons).toContain('Zona preferida (Chamberí)');
    expect(m.reasons).toContain('Tiene terraza');
  });

  it('matches zones ignoring accents and case', () => {
    const m = scoreMatch(client({ preferences: { districts: ['chamberi'] } }), property());
    expect(m.reasons).toContain('Zona preferida (Chamberí)');
  });

  it('gives partial credit up to 10 % over budget and none beyond', () => {
    const near = scoreMatch(client({ budgetMax: 280_000 }), property());
    const far = scoreMatch(client({ budgetMax: 200_000 }), property());
    expect(near.mismatches).toContain('Supera presupuesto en 7 %');
    expect(far.mismatches[0]).toMatch(/^Fuera de presupuesto/);
    expect(near.score).toBeGreaterThan(far.score);
  });

  it('flags properties far below the usual range', () => {
    const m = scoreMatch(client({ budgetMin: 600_000, budgetMax: 800_000 }), property());
    expect(m.reasons).toContain('Por debajo de su rango habitual');
  });

  it('scores features proportionally and lists the missing ones', () => {
    const m = scoreMatch(
      client({ preferences: { features: ['terraza', 'piscina'] } }),
      property(),
    );
    expect(m.reasons).toContain('Tiene terraza');
    expect(m.mismatches).toContain('Sin piscina');
  });

  it('penalises wrong type, too few bedrooms and too small area', () => {
    const good = scoreMatch(client({ preferences: { types: ['piso'], minBedrooms: 3, minArea: 80 } }), property());
    const bad = scoreMatch(
      client({ preferences: { types: ['chalet'], minBedrooms: 4, minArea: 150 } }),
      property(),
    );
    expect(bad.mismatches).toEqual(['Busca chalet', 'Pide 4+ dormitorios', 'Pide 150+ m²']);
    expect(bad.score).toBeLessThan(good.score);
  });

  it('stays within 0-100 for a client without preferences', () => {
    const m = scoreMatch(client(), property());
    expect(m.score).toBeGreaterThan(0);
    expect(m.score).toBeLessThan(100);
  });
});

describe('isSeeking / isAvailable', () => {
  it('only treats active buyers, tenants and investors as seeking', () => {
    expect(isSeeking(client({ type: 'inquilino', status: 'nuevo' }))).toBe(true);
    expect(isSeeking(client({ type: 'propietario' }))).toBe(false);
    expect(isSeeking(client({ status: 'cerrado' }))).toBe(false);
    expect(isSeeking(client({ status: 'perdido' }))).toBe(false);
  });

  it('treats available and reserved properties as on the market', () => {
    expect(isAvailable(property({ status: 'disponible' }))).toBe(true);
    expect(isAvailable(property({ status: 'reservado' }))).toBe(true);
    expect(isAvailable(property({ status: 'vendido' }))).toBe(false);
    expect(isAvailable(property({ status: 'borrador' }))).toBe(false);
  });
});

describe('scoreMatch in English', () => {
  it('explains the match in the request language', async () => {
    const { withLang } = await import('../common/i18n.js');
    const m = withLang('en', () =>
      scoreMatch(
        client({
          budgetMax: 280_000,
          preferences: { types: ['chalet'], cities: ['Madrid'], features: ['terraza', 'aire_acondicionado'] },
        }),
        property(),
      ),
    );
    expect(m.reasons).toEqual(['Preferred area (Chamberí)', 'Has terrace']);
    expect(m.mismatches).toEqual(['Wants villa', '7% over budget', 'No air conditioning']);
  });
});
