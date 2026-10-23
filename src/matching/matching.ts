import { featureLabel, requestLang, tr, typeLabel } from '../common/i18n.js';
import type { Client, Property } from '../db/schema.js';

export interface MatchResult {
  score: number;
  reasons: string[];
  mismatches: string[];
}

const eur = (n: number) =>
  new Intl.NumberFormat(requestLang() === 'en' ? 'en-GB' : 'es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(n);

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Deterministic client ↔ property fit score (0-100). Fast enough to run over
 * the whole portfolio; Claude is then used to explain and pitch the best fits.
 */
export function scoreMatch(client: Client, property: Property): MatchResult {
  const prefs = client.preferences ?? {};
  const reasons: string[] = [];
  const mismatches: string[] = [];

  if (prefs.operation && prefs.operation !== property.operation) {
    return { score: 0, reasons, mismatches: [tr('Operación distinta', 'Different operation')] };
  }

  let score = 0;
  let max = 0;

  max += 25;
  if (!prefs.types?.length) score += 15;
  else if (prefs.types.includes(property.type)) {
    score += 25;
    reasons.push(tr(`Tipo buscado (${typeLabel(property.type)})`, `Wanted type (${typeLabel(property.type)})`));
  } else {
    const wanted = prefs.types.map(typeLabel).join('/');
    mismatches.push(tr(`Busca ${wanted}`, `Wants ${wanted}`));
  }

  max += 25;
  const zones = [...(prefs.cities ?? []), ...(prefs.districts ?? [])].map(
    norm,
  );
  if (!zones.length) score += 15;
  else if (
    zones.includes(norm(property.city)) ||
    (property.district && zones.includes(norm(property.district)))
  ) {
    score += 25;
    reasons.push(tr(`Zona preferida (${property.district ?? property.city})`, `Preferred area (${property.district ?? property.city})`));
  } else mismatches.push(tr(`Prefiere ${prefs.cities?.join(', ')}`, `Prefers ${prefs.cities?.join(', ')}`));

  max += 30;
  const { budgetMin, budgetMax } = client;
  if (budgetMax == null) score += 18;
  else if (property.price <= budgetMax) {
    if (budgetMin != null && property.price < budgetMin * 0.7) {
      score += 18;
      reasons.push(tr('Por debajo de su rango habitual', 'Below their usual range'));
    } else {
      score += 30;
      reasons.push(tr(`Dentro de presupuesto (${eur(budgetMax)})`, `Within budget (${eur(budgetMax)})`));
    }
  } else if (property.price <= budgetMax * 1.1) {
    score += 15;
    const over = Math.round((property.price / budgetMax - 1) * 100);
    mismatches.push(tr(`Supera presupuesto en ${over} %`, `${over}% over budget`));
  } else mismatches.push(tr(`Fuera de presupuesto (máx. ${eur(budgetMax)})`, `Over budget (max. ${eur(budgetMax)})`));

  max += 10;
  if (prefs.minBedrooms == null || property.bedrooms >= prefs.minBedrooms) {
    score += 10;
    if (prefs.minBedrooms) reasons.push(tr(`${property.bedrooms} dormitorios`, `${property.bedrooms} bedrooms`));
  } else mismatches.push(tr(`Pide ${prefs.minBedrooms}+ dormitorios`, `Wants ${prefs.minBedrooms}+ bedrooms`));

  if (prefs.minArea != null) {
    max += 10;
    if (property.area >= prefs.minArea) {
      score += 10;
      reasons.push(`${property.area} m²`);
    } else mismatches.push(tr(`Pide ${prefs.minArea}+ m²`, `Wants ${prefs.minArea}+ m²`));
  }

  max += 10;
  const wanted = prefs.features ?? [];
  if (!wanted.length) score += 6;
  else {
    const hit = wanted.filter((f) => property.features.includes(f));
    score += Math.round((10 * hit.length) / wanted.length);
    if (hit.length) reasons.push(tr('Tiene ', 'Has ') + hit.map(featureLabel).join(', '));
    const miss = wanted.filter((f) => !property.features.includes(f));
    if (miss.length) mismatches.push(tr('Sin ', 'No ') + miss.map(featureLabel).join(', '));
  }

  return { score: Math.round((score / max) * 100), reasons, mismatches };
}

export const isSeeking = (c: Client) =>
  ['comprador', 'inquilino', 'inversor'].includes(c.type) &&
  !['cerrado', 'perdido'].includes(c.status);

export const isAvailable = (p: Property) =>
  p.status === 'disponible' || p.status === 'reservado';
