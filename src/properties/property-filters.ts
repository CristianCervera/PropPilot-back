import { z } from 'zod';
import { isAllowedImageUrl } from '../common/uploads.js';
import { patchSchema } from '../common/zod-validation.pipe.js';
import {
  OPERATIONS,
  PROPERTY_FEATURES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
} from '../db/schema.js';

/** Accepts `a,b,c` from query strings as well as real arrays. */
const list = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v),
    z.array(item),
  );

export const PropertyFiltersSchema = z.object({
  q: z.string().trim().min(1).optional(),
  operation: z.enum(OPERATIONS).optional(),
  types: list(z.enum(PROPERTY_TYPES)).optional(),
  statuses: list(z.enum(PROPERTY_STATUSES)).optional(),
  cities: list(z.string()).optional(),
  districts: list(z.string()).optional(),
  priceMin: z.coerce.number().int().nonnegative().optional(),
  priceMax: z.coerce.number().int().nonnegative().optional(),
  minBedrooms: z.coerce.number().int().nonnegative().optional(),
  minBathrooms: z.coerce.number().int().nonnegative().optional(),
  minArea: z.coerce.number().int().nonnegative().optional(),
  maxArea: z.coerce.number().int().nonnegative().optional(),
  features: list(z.enum(PROPERTY_FEATURES)).optional(),
  sort: z.enum(['recent', 'price_asc', 'price_desc', 'area_desc']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

export type PropertyFilters = z.infer<typeof PropertyFiltersSchema>;

export const PropertyInputSchema = z.object({
  title: z.string().trim().min(3),
  description: z.string().nullish(),
  type: z.enum(PROPERTY_TYPES),
  operation: z.enum(OPERATIONS),
  status: z.enum(PROPERTY_STATUSES).default('borrador'),
  price: z.coerce.number().int().positive(),
  area: z.coerce.number().int().positive(),
  bedrooms: z.coerce.number().int().nonnegative().default(0),
  bathrooms: z.coerce.number().int().nonnegative().default(0),
  floor: z.coerce.number().int().nullish(),
  yearBuilt: z.coerce.number().int().min(1700).max(2100).nullish(),
  energyRating: z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G']).nullish(),
  features: z.array(z.enum(PROPERTY_FEATURES)).default([]),
  images: z
    .array(z.string().refine(isAllowedImageUrl, 'Debe ser una imagen subida o una URL https'))
    .max(60)
    .default([]),
  address: z.string().nullish(),
  city: z.string().trim().min(1),
  district: z.string().nullish(),
  postalCode: z.string().nullish(),
  lat: z.coerce.number().min(-90).max(90).nullish(),
  lng: z.coerce.number().min(-180).max(180).nullish(),
  highlighted: z.boolean().default(false),
  ownerId: z.coerce.number().int().nullish(),
});

export const PropertyPatchSchema = patchSchema(PropertyInputSchema);
export type PropertyInput = z.infer<typeof PropertyInputSchema>;
