import { PropertyFiltersSchema, PropertyInputSchema, PropertyPatchSchema } from './property-filters.js';

describe('PropertyFiltersSchema', () => {
  it('parses comma-separated query strings and coerces numbers', () => {
    const f = PropertyFiltersSchema.parse({
      types: 'piso,atico',
      features: 'piscina,',
      priceMax: '450000',
      minBedrooms: '2',
    });
    expect(f).toEqual({ types: ['piso', 'atico'], features: ['piscina'], priceMax: 450000, minBedrooms: 2 });
  });

  it('accepts real arrays too', () => {
    expect(PropertyFiltersSchema.parse({ cities: ['Madrid', 'Málaga'] }).cities).toEqual(['Madrid', 'Málaga']);
  });

  it('rejects unknown enum values, negative numbers and oversized pages', () => {
    expect(PropertyFiltersSchema.safeParse({ types: 'castillo' }).success).toBe(false);
    expect(PropertyFiltersSchema.safeParse({ priceMin: '-1' }).success).toBe(false);
    expect(PropertyFiltersSchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(PropertyFiltersSchema.safeParse({ sort: 'random' }).success).toBe(false);
  });

  it('drops an empty search text', () => {
    expect(PropertyFiltersSchema.safeParse({ q: '   ' }).success).toBe(false);
  });
});

describe('PropertyInputSchema', () => {
  const valid = { title: 'Piso en el centro', type: 'piso', operation: 'venta', price: '250000', area: 80, city: 'Sevilla' };

  it('fills defaults for a minimal property', () => {
    expect(PropertyInputSchema.parse(valid)).toMatchObject({
      status: 'borrador',
      price: 250000,
      bedrooms: 0,
      bathrooms: 0,
      features: [],
      images: [],
      highlighted: false,
    });
  });

  it('validates ranges', () => {
    expect(PropertyInputSchema.safeParse({ ...valid, price: 0 }).success).toBe(false);
    expect(PropertyInputSchema.safeParse({ ...valid, lat: 91 }).success).toBe(false);
    expect(PropertyInputSchema.safeParse({ ...valid, energyRating: 'Z' }).success).toBe(false);
    expect(PropertyInputSchema.safeParse({ ...valid, title: 'ab' }).success).toBe(false);
  });

  it('allows partial patches', () => {
    // Regression: a status or price change must not reset images, features, etc.
    expect(PropertyPatchSchema.parse({ price: '199000' })).toEqual({ price: 199000 });
    expect(PropertyPatchSchema.parse({ status: 'vendido' })).toEqual({ status: 'vendido' });
  });
});
