import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

export const PROPERTY_TYPES = [
  'piso',
  'atico',
  'duplex',
  'casa',
  'chalet',
  'estudio',
  'local',
  'oficina',
  'terreno',
] as const;
export const OPERATIONS = ['venta', 'alquiler'] as const;
export const PROPERTY_STATUSES = [
  'borrador',
  'disponible',
  'reservado',
  'vendido',
  'alquilado',
] as const;
export const PROPERTY_FEATURES = [
  'ascensor',
  'parking',
  'piscina',
  'terraza',
  'jardin',
  'trastero',
  'aire_acondicionado',
  'calefaccion',
  'amueblado',
  'exterior',
  'vistas',
  'portero',
  'gimnasio',
  'domotica',
  'mascotas',
] as const;
export const CLIENT_TYPES = [
  'comprador',
  'inquilino',
  'vendedor',
  'propietario',
  'inversor',
] as const;
export const CLIENT_STATUSES = [
  'nuevo',
  'contactado',
  'cualificado',
  'visitando',
  'negociando',
  'cerrado',
  'perdido',
] as const;
export const VISIT_STATUSES = ['programada', 'realizada', 'cancelada'] as const;

export type PropertyType = (typeof PROPERTY_TYPES)[number];
export type Operation = (typeof OPERATIONS)[number];
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];
export type PropertyFeature = (typeof PROPERTY_FEATURES)[number];
export type ClientType = (typeof CLIENT_TYPES)[number];
export type ClientStatus = (typeof CLIENT_STATUSES)[number];
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export interface ClientPreferences {
  operation?: Operation;
  types?: PropertyType[];
  cities?: string[];
  districts?: string[];
  minBedrooms?: number;
  minArea?: number;
  features?: PropertyFeature[];
}

export const agents = pgTable('agents', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  phone: text('phone'),
  role: text('role').$type<'admin' | 'agent'>().notNull().default('agent'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const clients = pgTable('clients', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email'),
  phone: text('phone'),
  type: text('type').$type<ClientType>().notNull().default('comprador'),
  status: text('status').$type<ClientStatus>().notNull().default('nuevo'),
  source: text('source'),
  budgetMin: integer('budget_min'),
  budgetMax: integer('budget_max'),
  preferences: jsonb('preferences')
    .$type<ClientPreferences>()
    .notNull()
    .default({}),
  notes: text('notes'),
  leadScore: integer('lead_score'),
  aiSummary: text('ai_summary'),
  agentId: integer('agent_id').references(() => agents.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const properties = pgTable('properties', {
  id: serial('id').primaryKey(),
  reference: text('reference').notNull().unique(),
  title: text('title').notNull(),
  description: text('description'),
  type: text('type').$type<PropertyType>().notNull(),
  operation: text('operation').$type<Operation>().notNull(),
  status: text('status').$type<PropertyStatus>().notNull().default('borrador'),
  price: integer('price').notNull(),
  area: integer('area').notNull(),
  bedrooms: integer('bedrooms').notNull().default(0),
  bathrooms: integer('bathrooms').notNull().default(0),
  floor: integer('floor'),
  yearBuilt: integer('year_built'),
  energyRating: text('energy_rating'),
  features: jsonb('features').$type<PropertyFeature[]>().notNull().default([]),
  images: jsonb('images').$type<string[]>().notNull().default([]),
  address: text('address'),
  city: text('city').notNull(),
  district: text('district'),
  postalCode: text('postal_code'),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  highlighted: boolean('highlighted').notNull().default(false),
  aiValuation: jsonb('ai_valuation').$type<Record<string, unknown>>(),
  ownerId: integer('owner_id').references(() => clients.id, {
    onDelete: 'set null',
  }),
  agentId: integer('agent_id').references(() => agents.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const visits = pgTable('visits', {
  id: serial('id').primaryKey(),
  propertyId: integer('property_id')
    .notNull()
    .references(() => properties.id, { onDelete: 'cascade' }),
  clientId: integer('client_id')
    .notNull()
    .references(() => clients.id, { onDelete: 'cascade' }),
  agentId: integer('agent_id').references(() => agents.id, {
    onDelete: 'set null',
  }),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
  durationMin: integer('duration_min').notNull().default(45),
  status: text('status').$type<VisitStatus>().notNull().default('programada'),
  notes: text('notes'),
  feedback: text('feedback'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Copilot conversations are kept server-side so the full assistant content
 * (including thinking blocks) is replayed unchanged on every turn. */
export const conversations = pgTable('conversations', {
  id: serial('id').primaryKey(),
  agentId: integer('agent_id')
    .notNull()
    .references(() => agents.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  messages: jsonb('messages').$type<unknown[]>().notNull().default([]),
  /** UI payloads (cards to render) keyed by tool_use id. */
  toolUi: jsonb('tool_ui').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const clientsRelations = relations(clients, ({ one, many }) => ({
  agent: one(agents, { fields: [clients.agentId], references: [agents.id] }),
  visits: many(visits),
  ownedProperties: many(properties),
}));

export const propertiesRelations = relations(properties, ({ one, many }) => ({
  owner: one(clients, {
    fields: [properties.ownerId],
    references: [clients.id],
  }),
  agent: one(agents, {
    fields: [properties.agentId],
    references: [agents.id],
  }),
  visits: many(visits),
}));

export const visitsRelations = relations(visits, ({ one }) => ({
  property: one(properties, {
    fields: [visits.propertyId],
    references: [properties.id],
  }),
  client: one(clients, { fields: [visits.clientId], references: [clients.id] }),
  agent: one(agents, { fields: [visits.agentId], references: [agents.id] }),
}));

export type Agent = typeof agents.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type NewClient = typeof clients.$inferInsert;
export type Property = typeof properties.$inferSelect;
export type NewProperty = typeof properties.$inferInsert;
export type Visit = typeof visits.$inferSelect;
export type NewVisit = typeof visits.$inferInsert;
export type Conversation = typeof conversations.$inferSelect;
