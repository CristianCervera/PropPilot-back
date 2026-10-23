import { z } from 'zod';
import {
  OPERATIONS,
  PROPERTY_FEATURES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
} from '../db/schema.js';

// Schemas sent to Claude as structured-output formats. Every field is
// required (nullable when unknown) so the model always answers explicitly.

export const SearchIntentSchema = z.object({
  interpretation: z
    .string()
    .describe('Resumen breve en español de lo que busca el usuario'),
  operation: z.enum(OPERATIONS).nullable(),
  types: z.array(z.enum(PROPERTY_TYPES)),
  cities: z.array(z.string()),
  districts: z.array(z.string()),
  priceMin: z.number().int().nullable(),
  priceMax: z.number().int().nullable(),
  minBedrooms: z.number().int().nullable(),
  minBathrooms: z.number().int().nullable(),
  minArea: z.number().int().nullable(),
  maxArea: z.number().int().nullable(),
  features: z.array(z.enum(PROPERTY_FEATURES)),
  statuses: z.array(z.enum(PROPERTY_STATUSES)),
  keywords: z
    .string()
    .nullable()
    .describe('Una palabra clave literal para buscar en el texto, si hace falta'),
  sort: z.enum(['recent', 'price_asc', 'price_desc', 'area_desc']).nullable(),
});

export const PropertyDraftSchema = z.object({
  title: z.string(),
  description: z.string().nullable(),
  type: z.enum(PROPERTY_TYPES).nullable(),
  operation: z.enum(OPERATIONS).nullable(),
  price: z.number().int().nullable(),
  area: z.number().int().nullable(),
  bedrooms: z.number().int().nullable(),
  bathrooms: z.number().int().nullable(),
  floor: z.number().int().nullable(),
  yearBuilt: z.number().int().nullable(),
  energyRating: z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G']).nullable(),
  features: z.array(z.enum(PROPERTY_FEATURES)),
  address: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  postalCode: z.string().nullable(),
  missing: z
    .array(z.string())
    .describe('Datos importantes que faltan y conviene pedir al propietario'),
});

export const ListingSchema = z.object({
  title: z.string(),
  description: z.string(),
  highlights: z.array(z.string()),
  socialPost: z.string(),
  seoKeywords: z.array(z.string()),
  photoInsights: z
    .array(z.string())
    .describe('Observaciones sobre las fotos: qué destacan y qué mejorar'),
});

export const ValuationSchema = z.object({
  estimatedPrice: z.number().int(),
  rangeLow: z.number().int(),
  rangeHigh: z.number().int(),
  pricePerM2: z.number().int(),
  confidence: z.enum(['baja', 'media', 'alta']),
  verdict: z.enum(['por_debajo', 'en_mercado', 'por_encima']),
  summary: z.string(),
  factors: z.array(
    z.object({
      factor: z.string(),
      impact: z.enum(['positivo', 'negativo', 'neutro']),
      detail: z.string(),
    }),
  ),
  recommendation: z.string(),
});

export const ClientInsightsSchema = z.object({
  leadScore: z.number().int().describe('0-100'),
  temperature: z.enum(['frio', 'templado', 'caliente']),
  summary: z.string(),
  nextBestAction: z.string(),
  followUpMessage: z.string(),
  risks: z.array(z.string()),
  recommendations: z.array(
    z.object({ propertyId: z.number().int(), reason: z.string() }),
  ),
});

export const PitchSchema = z.object({
  subject: z.string().nullable(),
  message: z.string(),
});

export const BriefingSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  priorities: z.array(
    z.object({
      title: z.string(),
      detail: z.string(),
      kind: z.enum(['visita', 'lead', 'inmueble', 'mercado']),
      propertyId: z.number().int().nullable(),
      clientId: z.number().int().nullable(),
    }),
  ),
});
