import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { tr } from '../common/i18n.js';
import { DB, type Db } from '../db/database.js';
import { properties, visits, type Property } from '../db/schema.js';
import type { PropertyFilters, PropertyInput } from './property-filters.js';

@Injectable()
export class PropertiesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(filters: PropertyFilters) {
    const where = and(...this.conditions(filters));
    const order = {
      recent: [desc(properties.highlighted), desc(properties.createdAt)],
      price_asc: [asc(properties.price)],
      price_desc: [desc(properties.price)],
      area_desc: [desc(properties.area)],
    }[filters.sort ?? 'recent'];

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(properties)
        .where(where)
        .orderBy(...order)
        .limit(filters.limit ?? 60)
        .offset(filters.offset ?? 0),
      this.db.select({ total: count() }).from(properties).where(where),
    ]);
    return { items, total };
  }

  private conditions(f: PropertyFilters): SQL[] {
    const c: (SQL | undefined)[] = [];
    if (f.q) {
      const like = `%${f.q}%`;
      c.push(
        or(
          ilike(properties.title, like),
          ilike(properties.description, like),
          ilike(properties.address, like),
          ilike(properties.city, like),
          ilike(properties.district, like),
          ilike(properties.reference, like),
        ),
      );
    }
    if (f.operation) c.push(eq(properties.operation, f.operation));
    if (f.types?.length) c.push(inArray(properties.type, f.types));
    if (f.statuses?.length) c.push(inArray(properties.status, f.statuses));
    if (f.cities?.length)
      c.push(or(...f.cities.map((city) => ilike(properties.city, city))));
    if (f.districts?.length)
      c.push(or(...f.districts.map((d) => ilike(properties.district, d))));
    if (f.priceMin != null) c.push(gte(properties.price, f.priceMin));
    if (f.priceMax != null) c.push(lte(properties.price, f.priceMax));
    if (f.minBedrooms != null) c.push(gte(properties.bedrooms, f.minBedrooms));
    if (f.minBathrooms != null)
      c.push(gte(properties.bathrooms, f.minBathrooms));
    if (f.minArea != null) c.push(gte(properties.area, f.minArea));
    if (f.maxArea != null) c.push(lte(properties.area, f.maxArea));
    if (f.features?.length)
      c.push(
        sql`${properties.features} @> ${JSON.stringify(f.features)}::jsonb`,
      );
    return c.filter((x): x is SQL => x !== undefined);
  }

  async get(id: number): Promise<Property> {
    const property = await this.db.query.properties.findFirst({
      where: eq(properties.id, id),
    });
    if (!property) throw new NotFoundException(tr('Inmueble no encontrado', 'Property not found'));
    return property;
  }

  async getDetail(id: number) {
    const property = await this.db.query.properties.findFirst({
      where: eq(properties.id, id),
      with: {
        owner: true,
        agent: { columns: { id: true, name: true, email: true, phone: true } },
        visits: {
          with: { client: { columns: { id: true, name: true } } },
          orderBy: desc(visits.scheduledAt),
        },
      },
    });
    if (!property) throw new NotFoundException(tr('Inmueble no encontrado', 'Property not found'));
    return property;
  }

  async create(input: PropertyInput, agentId: number) {
    const [{ next }] = await this.db
      .select({ next: sql<number>`coalesce(max(${properties.id}), 0) + 1001` })
      .from(properties);
    const [created] = await this.db
      .insert(properties)
      .values({ ...input, reference: `PP-${next}`, agentId })
      .returning();
    return created;
  }

  async update(id: number, patch: Partial<PropertyInput>) {
    const [updated] = await this.db
      .update(properties)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(properties.id, id))
      .returning();
    if (!updated) throw new NotFoundException(tr('Inmueble no encontrado', 'Property not found'));
    return updated;
  }

  async remove(id: number) {
    const deleted = await this.db
      .delete(properties)
      .where(eq(properties.id, id))
      .returning({ id: properties.id });
    if (!deleted.length) throw new NotFoundException(tr('Inmueble no encontrado', 'Property not found'));
  }

  async addImages(id: number, urls: string[]) {
    const property = await this.get(id);
    return this.update(id, { images: [...property.images, ...urls] });
  }

  async locations() {
    const rows = await this.db
      .selectDistinct({ city: properties.city, district: properties.district })
      .from(properties)
      .orderBy(properties.city, properties.district);
    const map = new Map<string, string[]>();
    for (const { city, district } of rows) {
      const list = map.get(city) ?? [];
      if (district) list.push(district);
      map.set(city, list);
    }
    return [...map].map(([city, districts]) => ({ city, districts }));
  }
}
