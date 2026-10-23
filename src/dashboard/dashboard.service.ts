import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, lte, sql, sum } from 'drizzle-orm';
import { DB, type Db } from '../db/database.js';
import { clients, properties, visits } from '../db/schema.js';

@Injectable()
export class DashboardService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async stats() {
    const now = new Date();
    const in7days = new Date(now.getTime() + 7 * 86400000);
    const ago30 = new Date(now.getTime() - 30 * 86400000);

    const [
      byStatus,
      byCity,
      byType,
      [saleValue],
      [rentValue],
      pipeline,
      upcoming,
      hotLeads,
      [newClients],
      [visitsDone],
      staleListings,
    ] = await Promise.all([
      this.db
        .select({ status: properties.status, total: count() })
        .from(properties)
        .groupBy(properties.status),
      this.db
        .select({
          city: properties.city,
          total: count(),
          avgPriceM2: sql<number>`round(avg(${properties.price}::numeric / nullif(${properties.area}, 0)))::int`,
        })
        .from(properties)
        .where(eq(properties.operation, 'venta'))
        .groupBy(properties.city)
        .orderBy(desc(count())),
      this.db
        .select({ type: properties.type, total: count() })
        .from(properties)
        .groupBy(properties.type)
        .orderBy(desc(count())),
      this.db
        .select({ value: sum(properties.price).mapWith(Number) })
        .from(properties)
        .where(
          and(
            eq(properties.operation, 'venta'),
            eq(properties.status, 'disponible'),
          ),
        ),
      this.db
        .select({ value: sum(properties.price).mapWith(Number) })
        .from(properties)
        .where(
          and(
            eq(properties.operation, 'alquiler'),
            eq(properties.status, 'disponible'),
          ),
        ),
      this.db
        .select({ status: clients.status, total: count() })
        .from(clients)
        .groupBy(clients.status),
      this.db.query.visits.findMany({
        where: and(
          gte(visits.scheduledAt, new Date(now.getTime() - 3600000)),
          lte(visits.scheduledAt, in7days),
          eq(visits.status, 'programada'),
        ),
        orderBy: asc(visits.scheduledAt),
        limit: 6,
        with: {
          property: {
            columns: { id: true, title: true, city: true, images: true },
          },
          client: { columns: { id: true, name: true } },
        },
      }),
      this.db
        .select()
        .from(clients)
        .where(
          sql`${clients.status} not in ('cerrado', 'perdido') and coalesce(${clients.leadScore}, 0) >= 70`,
        )
        .orderBy(desc(clients.leadScore))
        .limit(5),
      this.db
        .select({ value: count() })
        .from(clients)
        .where(gte(clients.createdAt, ago30)),
      this.db
        .select({ value: count() })
        .from(visits)
        .where(and(eq(visits.status, 'realizada'), gte(visits.scheduledAt, ago30))),
      this.db
        .select({
          id: properties.id,
          title: properties.title,
          createdAt: properties.createdAt,
          status: properties.status,
        })
        .from(properties)
        .where(
          sql`${properties.status} in ('disponible', 'borrador') and ${properties.id} not in (select ${visits.propertyId} from ${visits})`,
        )
        .orderBy(asc(properties.createdAt))
        .limit(5),
    ]);

    return {
      kpis: {
        activeListings:
          byStatus.find((s) => s.status === 'disponible')?.total ?? 0,
        portfolioSaleValue: saleValue?.value ?? 0,
        monthlyRentValue: rentValue?.value ?? 0,
        newClients30d: newClients.value,
        visitsDone30d: visitsDone.value,
        upcomingVisits: upcoming.length,
      },
      propertiesByStatus: byStatus,
      propertiesByCity: byCity,
      propertiesByType: byType,
      clientPipeline: pipeline,
      upcomingVisits: upcoming,
      hotLeads,
      staleListings,
    };
  }
}
