import type Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthUser } from '../../auth/auth.guard.js';
import { ClientsService } from '../../clients/clients.service.js';
import { DashboardService } from '../../dashboard/dashboard.service.js';
import {
  CLIENT_STATUSES,
  CLIENT_TYPES,
  OPERATIONS,
  PROPERTY_FEATURES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  VISIT_STATUSES,
  type Client,
  type Property,
} from '../../db/schema.js';
import { MatchingService } from '../../matching/matching.service.js';
import { PropertiesService } from '../../properties/properties.service.js';
import { VisitsService } from '../../visits/visits.service.js';
import { propertyForPrompt } from '../ai.service.js';

/** Card payloads the frontend renders next to the assistant's answer. */
export type ToolUi =
  | { kind: 'properties'; items: PropertyCard[] }
  | { kind: 'clients'; items: ClientCard[] }
  | { kind: 'visit'; visit: { id: number; scheduledAt: string; propertyId: number; clientId: number } }
  | { kind: 'stats'; kpis: Record<string, number> };

interface PropertyCard {
  id: number;
  reference: string;
  title: string;
  price: number;
  operation: string;
  status: string;
  city: string;
  district: string | null;
  bedrooms: number;
  area: number;
  image: string | null;
  score?: number;
}
interface ClientCard {
  id: number;
  name: string;
  type: string;
  status: string;
  budgetMax: number | null;
  leadScore: number | null;
  score?: number;
}

export interface ToolOutput {
  result: unknown;
  ui?: ToolUi;
}

interface CopilotTool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  run(input: z.infer<S>, agent: AuthUser): Promise<ToolOutput>;
}

const propertyCard = (p: Property, score?: number): PropertyCard => ({
  id: p.id,
  reference: p.reference,
  title: p.title,
  price: p.price,
  operation: p.operation,
  status: p.status,
  city: p.city,
  district: p.district,
  bedrooms: p.bedrooms,
  area: p.area,
  image: p.images[0] ?? null,
  score,
});

const clientCard = (c: Client, score?: number): ClientCard => ({
  id: c.id,
  name: c.name,
  type: c.type,
  status: c.status,
  budgetMax: c.budgetMax,
  leadScore: c.leadScore,
  score,
});

const clientForPrompt = (c: Client) => ({
  id: c.id,
  nombre: c.name,
  email: c.email,
  telefono: c.phone,
  tipo: c.type,
  estado: c.status,
  origen: c.source,
  presupuesto: { min: c.budgetMin, max: c.budgetMax },
  preferencias: c.preferences,
  notas: c.notes,
  leadScore: c.leadScore,
  resumenIA: c.aiSummary,
});

const tool = <S extends z.ZodType>(t: CopilotTool<S>) => t as unknown as CopilotTool;

@Injectable()
export class CopilotTools {
  readonly tools: CopilotTool[];

  constructor(
    private readonly properties: PropertiesService,
    private readonly clients: ClientsService,
    private readonly visits: VisitsService,
    private readonly matching: MatchingService,
    private readonly dashboard: DashboardService,
  ) {
    this.tools = [
      tool({
        name: 'search_properties',
        description:
          'Busca inmuebles de la cartera con filtros. Úsala para cualquier pregunta sobre qué inmuebles hay, precios, zonas o características. Devuelve como máximo 12 resultados y el total.',
        schema: z.object({
          text: z.string().optional().describe('Texto libre: título, dirección, referencia...'),
          operation: z.enum(OPERATIONS).optional(),
          types: z.array(z.enum(PROPERTY_TYPES)).optional(),
          statuses: z.array(z.enum(PROPERTY_STATUSES)).optional(),
          cities: z.array(z.string()).optional(),
          districts: z.array(z.string()).optional(),
          priceMin: z.number().int().optional(),
          priceMax: z.number().int().optional(),
          minBedrooms: z.number().int().optional(),
          minArea: z.number().int().optional(),
          features: z.array(z.enum(PROPERTY_FEATURES)).optional(),
          sort: z.enum(['recent', 'price_asc', 'price_desc', 'area_desc']).optional(),
        }),
        run: async ({ text, ...filters }) => {
          const { items, total } = await this.properties.list({
            ...filters,
            q: text,
            limit: 12,
          });
          return {
            result: {
              total,
              items: items.map((p) => ({ ...propertyForPrompt(p), descripcion: undefined })),
            },
            ui: { kind: 'properties', items: items.map((p) => propertyCard(p)) },
          };
        },
      }),
      tool({
        name: 'get_property',
        description:
          'Ficha completa de un inmueble por id: datos, descripción, propietario, visitas y última valoración IA.',
        schema: z.object({ id: z.number().int() }),
        run: async ({ id }) => {
          const p = await this.properties.getDetail(id);
          return {
            result: {
              ...propertyForPrompt(p),
              propietario: p.owner ? { id: p.owner.id, nombre: p.owner.name } : null,
              visitas: p.visits.map((v) => ({
                fecha: v.scheduledAt,
                cliente: v.client.name,
                estado: v.status,
                feedback: v.feedback,
              })),
              valoracionIA: p.aiValuation,
            },
            ui: { kind: 'properties', items: [propertyCard(p)] },
          };
        },
      }),
      tool({
        name: 'search_clients',
        description: 'Busca clientes/leads por texto, estado del embudo o tipo.',
        schema: z.object({
          text: z.string().optional(),
          statuses: z.array(z.enum(CLIENT_STATUSES)).optional(),
          type: z.enum(CLIENT_TYPES).optional(),
        }),
        run: async ({ text, statuses, type }) => {
          const items = await this.clients.list({ q: text, statuses, type });
          return {
            result: { total: items.length, items: items.slice(0, 20).map(clientForPrompt) },
            ui: { kind: 'clients', items: items.slice(0, 12).map((c) => clientCard(c)) },
          };
        },
      }),
      tool({
        name: 'get_client',
        description: 'Ficha completa de un cliente por id, con su historial de visitas.',
        schema: z.object({ id: z.number().int() }),
        run: async ({ id }) => {
          const c = await this.clients.get(id);
          return {
            result: {
              ...clientForPrompt(c),
              visitas: c.visits.map((v) => ({
                fecha: v.scheduledAt,
                inmueble: { id: v.property.id, titulo: v.property.title },
                estado: v.status,
                notas: v.notes,
                feedback: v.feedback,
              })),
            },
            ui: { kind: 'clients', items: [clientCard(c)] },
          };
        },
      }),
      tool({
        name: 'find_matches',
        description:
          'Cruce inteligente: con propertyId devuelve los clientes que mejor encajan con ese inmueble; con clientId, los inmuebles que mejor encajan con ese cliente. Incluye puntuación 0-100, motivos y pegas.',
        schema: z.object({
          propertyId: z.number().int().optional(),
          clientId: z.number().int().optional(),
        }),
        run: async ({ propertyId, clientId }) => {
          if (propertyId) {
            const matches = await this.matching.clientsForProperty(propertyId);
            return {
              result: matches.map((m) => ({
                cliente: { id: m.client.id, nombre: m.client.name, estado: m.client.status },
                puntuacion: m.score,
                motivos: m.reasons,
                pegas: m.mismatches,
              })),
              ui: { kind: 'clients', items: matches.map((m) => clientCard(m.client, m.score)) },
            };
          }
          if (clientId) {
            const matches = await this.matching.propertiesForClient(clientId);
            return {
              result: matches.map((m) => ({
                inmueble: { id: m.property.id, titulo: m.property.title, precio: m.property.price },
                puntuacion: m.score,
                motivos: m.reasons,
                pegas: m.mismatches,
              })),
              ui: {
                kind: 'properties',
                items: matches.map((m) => propertyCard(m.property, m.score)),
              },
            };
          }
          throw new Error('Indica propertyId o clientId');
        },
      }),
      tool({
        name: 'list_visits',
        description: 'Lista visitas de la agenda en un rango de fechas (ISO 8601).',
        schema: z.object({
          from: z.string().optional().describe('ISO 8601'),
          to: z.string().optional().describe('ISO 8601'),
          status: z.enum(VISIT_STATUSES).optional(),
        }),
        run: async ({ from, to, status }) => {
          const items = await this.visits.list({
            from: from ? new Date(from) : undefined,
            to: to ? new Date(to) : undefined,
            status,
          });
          return {
            result: items.map((v) => ({
              id: v.id,
              fecha: v.scheduledAt,
              duracionMin: v.durationMin,
              estado: v.status,
              inmueble: { id: v.property.id, titulo: v.property.title, direccion: v.property.address },
              cliente: { id: v.client.id, nombre: v.client.name, telefono: v.client.phone },
              notas: v.notes,
              feedback: v.feedback,
            })),
          };
        },
      }),
      tool({
        name: 'schedule_visit',
        description:
          'Agenda una visita de un cliente a un inmueble. Solo si el usuario lo pide de forma explícita. Antes comprueba ids con las otras herramientas.',
        schema: z.object({
          propertyId: z.number().int(),
          clientId: z.number().int(),
          scheduledAt: z.string().describe('ISO 8601 con zona horaria, p. ej. 2026-05-04T17:00:00+02:00'),
          durationMin: z.number().int().optional(),
          notes: z.string().optional(),
        }),
        run: async (input, agent) => {
          const scheduledAt = new Date(input.scheduledAt);
          if (Number.isNaN(scheduledAt.getTime())) throw new Error('Fecha no válida');
          await Promise.all([
            this.properties.get(input.propertyId),
            this.clients.get(input.clientId),
          ]);
          const visit = await this.visits.create(
            {
              propertyId: input.propertyId,
              clientId: input.clientId,
              scheduledAt,
              durationMin: input.durationMin ?? 45,
              status: 'programada',
              notes: input.notes,
            },
            agent.id,
          );
          await this.clients.update(input.clientId, { status: 'visitando' });
          return {
            result: { ok: true, visitId: visit.id, fecha: visit.scheduledAt },
            ui: {
              kind: 'visit',
              visit: {
                id: visit.id,
                scheduledAt: visit.scheduledAt.toISOString(),
                propertyId: visit.propertyId,
                clientId: visit.clientId,
              },
            },
          };
        },
      }),
      tool({
        name: 'update_client',
        description:
          'Actualiza el estado de un cliente en el embudo y/o añade una nota a su ficha. Solo si el usuario lo pide.',
        schema: z.object({
          id: z.number().int(),
          status: z.enum(CLIENT_STATUSES).optional(),
          note: z.string().optional(),
        }),
        run: async ({ id, status, note }) => {
          const current = await this.clients.get(id);
          const stamp = new Date().toLocaleDateString('es-ES');
          const updated = await this.clients.update(id, {
            ...(status && { status }),
            ...(note && {
              notes: [current.notes, `[${stamp}] ${note}`].filter(Boolean).join('\n'),
            }),
          });
          return {
            result: { ok: true, estado: updated.status },
            ui: { kind: 'clients', items: [clientCard(updated)] },
          };
        },
      }),
      tool({
        name: 'update_property',
        description:
          'Cambia el estado o el precio de un inmueble. Solo si el usuario lo pide de forma explícita.',
        schema: z.object({
          id: z.number().int(),
          status: z.enum(PROPERTY_STATUSES).optional(),
          price: z.number().int().optional(),
        }),
        run: async ({ id, status, price }) => {
          const updated = await this.properties.update(id, {
            ...(status && { status }),
            ...(price && { price }),
          });
          return {
            result: { ok: true, estado: updated.status, precio: updated.price },
            ui: { kind: 'properties', items: [propertyCard(updated)] },
          };
        },
      }),
      tool({
        name: 'portfolio_stats',
        description:
          'Métricas globales: inmuebles por estado/ciudad/tipo, valor de cartera, embudo de clientes, próximas visitas, leads calientes e inmuebles sin visitas.',
        schema: z.object({}),
        run: async () => {
          const stats = await this.dashboard.stats();
          return { result: stats, ui: { kind: 'stats', kpis: stats.kpis } };
        },
      }),
    ];
  }

  /** API tool definitions, in a fixed order so the prompt cache prefix is stable. */
  definitions(): Anthropic.Beta.Messages.BetaTool[] {
    return this.tools.map((t) => {
      const { $schema: _ignored, ...schema } = z.toJSONSchema(t.schema) as Record<string, unknown>;
      return {
        name: t.name,
        description: t.description,
        input_schema: schema as Anthropic.Beta.Messages.BetaTool.InputSchema,
        eager_input_streaming: true,
      };
    });
  }

  async execute(
    name: string,
    input: unknown,
    agent: AuthUser,
  ): Promise<ToolOutput & { isError?: boolean }> {
    const t = this.tools.find((x) => x.name === name);
    if (!t) return { result: `Herramienta desconocida: ${name}`, isError: true };
    // Inputs are streamed eagerly, so the server no longer validates them.
    const parsed = t.schema.safeParse(input);
    if (!parsed.success) {
      return {
        result: `Parámetros no válidos: ${z.prettifyError(parsed.error)}`,
        isError: true,
      };
    }
    try {
      return await t.run(parsed.data, agent);
    } catch (err) {
      return { result: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
}
