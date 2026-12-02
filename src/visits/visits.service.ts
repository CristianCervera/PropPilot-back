import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.guard.js';
import { assertCanManage } from '../auth/permissions.js';
import { patchSchema } from '../common/zod-validation.pipe.js';
import { tr } from '../common/i18n.js';
import { DB, type Db } from '../db/database.js';
import { VISIT_STATUSES, visits } from '../db/schema.js';

export const VisitFiltersSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: z.enum(VISIT_STATUSES).optional(),
  propertyId: z.coerce.number().int().optional(),
  clientId: z.coerce.number().int().optional(),
});
export type VisitFilters = z.infer<typeof VisitFiltersSchema>;

export const VisitInputSchema = z.object({
  propertyId: z.coerce.number().int(),
  clientId: z.coerce.number().int(),
  scheduledAt: z.coerce.date(),
  durationMin: z.coerce.number().int().min(10).max(480).default(45),
  status: z.enum(VISIT_STATUSES).default('programada'),
  notes: z.string().nullish(),
  feedback: z.string().nullish(),
});
export const VisitPatchSchema = patchSchema(VisitInputSchema);
export type VisitInput = z.infer<typeof VisitInputSchema>;

@Injectable()
export class VisitsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  list(f: VisitFilters) {
    const c: SQL[] = [];
    if (f.from) c.push(gte(visits.scheduledAt, f.from));
    if (f.to) c.push(lte(visits.scheduledAt, f.to));
    if (f.status) c.push(eq(visits.status, f.status));
    if (f.propertyId) c.push(eq(visits.propertyId, f.propertyId));
    if (f.clientId) c.push(eq(visits.clientId, f.clientId));
    return this.db.query.visits.findMany({
      where: and(...c),
      orderBy: asc(visits.scheduledAt),
      with: {
        property: {
          columns: {
            id: true,
            title: true,
            reference: true,
            address: true,
            city: true,
            images: true,
          },
        },
        client: { columns: { id: true, name: true, phone: true } },
      },
    });
  }

  async create(input: VisitInput, agentId: number) {
    const [created] = await this.db
      .insert(visits)
      .values({ ...input, agentId })
      .returning();
    return created;
  }

  async update(id: number, patch: Partial<VisitInput>) {
    const [updated] = await this.db
      .update(visits)
      .set(patch)
      .where(eq(visits.id, id))
      .returning();
    if (!updated) throw new NotFoundException(tr('Visita no encontrada', 'Viewing not found'));
    return updated;
  }

  async remove(id: number, user: AuthUser) {
    const visit = await this.db.query.visits.findFirst({
      where: eq(visits.id, id),
      columns: { agentId: true },
    });
    if (!visit) throw new NotFoundException(tr('Visita no encontrada', 'Viewing not found'));
    assertCanManage(user, visit.agentId);
    await this.db.delete(visits).where(eq(visits.id, id));
  }
}
