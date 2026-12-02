import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, ilike, inArray, or, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.guard.js';
import { assertCanManage } from '../auth/permissions.js';
import { containsPattern } from '../common/like.js';
import { z } from 'zod';
import { patchSchema } from '../common/zod-validation.pipe.js';
import { tr } from '../common/i18n.js';
import { DB, type Db } from '../db/database.js';
import {
  CLIENT_STATUSES,
  CLIENT_TYPES,
  clients,
  OPERATIONS,
  PROPERTY_FEATURES,
  PROPERTY_TYPES,
  visits,
} from '../db/schema.js';

export const ClientFiltersSchema = z.object({
  q: z.string().trim().min(1).optional(),
  statuses: z
    .preprocess(
      (v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v),
      z.array(z.enum(CLIENT_STATUSES)),
    )
    .optional(),
  type: z.enum(CLIENT_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});
export type ClientFilters = z.infer<typeof ClientFiltersSchema>;

export const ClientInputSchema = z.object({
  name: z.string().trim().min(2),
  email: z.email().nullish(),
  phone: z.string().nullish(),
  type: z.enum(CLIENT_TYPES).default('comprador'),
  status: z.enum(CLIENT_STATUSES).default('nuevo'),
  source: z.string().nullish(),
  budgetMin: z.coerce.number().int().nonnegative().nullish(),
  budgetMax: z.coerce.number().int().nonnegative().nullish(),
  preferences: z
    .object({
      operation: z.enum(OPERATIONS).optional(),
      types: z.array(z.enum(PROPERTY_TYPES)).optional(),
      cities: z.array(z.string()).optional(),
      districts: z.array(z.string()).optional(),
      minBedrooms: z.number().int().nonnegative().optional(),
      minArea: z.number().int().nonnegative().optional(),
      features: z.array(z.enum(PROPERTY_FEATURES)).optional(),
    })
    .default({}),
  notes: z.string().nullish(),
});
export const ClientPatchSchema = patchSchema(ClientInputSchema);
export type ClientInput = z.infer<typeof ClientInputSchema>;

@Injectable()
export class ClientsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(f: ClientFilters) {
    const c: (SQL | undefined)[] = [];
    if (f.q) {
      const like = containsPattern(f.q);
      c.push(
        or(
          ilike(clients.name, like),
          ilike(clients.email, like),
          ilike(clients.phone, like),
          ilike(clients.notes, like),
        ),
      );
    }
    if (f.statuses?.length) c.push(inArray(clients.status, f.statuses));
    if (f.type) c.push(eq(clients.type, f.type));
    const where = and(...c);
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(clients)
        .where(where)
        .orderBy(desc(clients.updatedAt), desc(clients.id))
        .limit(f.limit ?? 200)
        .offset(f.offset ?? 0),
      this.db.select({ total: count() }).from(clients).where(where),
    ]);
    return { items, total };
  }

  async get(id: number) {
    const client = await this.db.query.clients.findFirst({
      where: eq(clients.id, id),
      with: {
        visits: {
          with: {
            property: {
              columns: { id: true, title: true, reference: true, images: true },
            },
          },
          orderBy: desc(visits.scheduledAt),
        },
        ownedProperties: {
          columns: { id: true, title: true, reference: true, status: true },
        },
      },
    });
    if (!client) throw new NotFoundException(tr('Cliente no encontrado', 'Client not found'));
    return client;
  }

  async create(input: ClientInput, agentId: number) {
    const [created] = await this.db
      .insert(clients)
      .values({ ...input, agentId })
      .returning();
    return created;
  }

  async update(
    id: number,
    patch: Partial<ClientInput> & { leadScore?: number; aiSummary?: string },
  ) {
    const [updated] = await this.db
      .update(clients)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(clients.id, id))
      .returning();
    if (!updated) throw new NotFoundException(tr('Cliente no encontrado', 'Client not found'));
    return updated;
  }

  async remove(id: number, user: AuthUser) {
    const client = await this.db.query.clients.findFirst({
      where: eq(clients.id, id),
      columns: { agentId: true },
    });
    if (!client) throw new NotFoundException(tr('Cliente no encontrado', 'Client not found'));
    assertCanManage(user, client.agentId);
    await this.db.delete(clients).where(eq(clients.id, id));
  }
}
