import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

export type Lang = 'es' | 'en';

const store = new AsyncLocalStorage<Lang>();

/** Language of the current request (set from the `X-Lang` header); Spanish by default. */
export const requestLang = (): Lang => store.getStore() ?? 'es';

/** Inline bilingual message: `tr('Inmueble no encontrado', 'Property not found')`. */
export const tr = (es: string, en: string) => (requestLang() === 'en' ? en : es);

/** Express middleware: runs the rest of the request inside its language context. */
export function languageMiddleware(req: Request, _res: Response, next: NextFunction) {
  const header = String(req.headers['x-lang'] ?? req.headers['accept-language'] ?? '');
  store.run(header.toLowerCase().startsWith('en') ? 'en' : 'es', next);
}

/** Runs `fn` as if it were a request in `lang` (tests, background jobs). */
export const withLang = <T>(lang: Lang, fn: () => T) => store.run(lang, fn);

const TYPE_EN: Record<string, string> = {
  piso: 'flat',
  atico: 'penthouse',
  duplex: 'duplex',
  casa: 'house',
  chalet: 'villa',
  estudio: 'studio',
  local: 'retail unit',
  oficina: 'office',
  terreno: 'land',
};
const FEATURE_EN: Record<string, string> = {
  ascensor: 'lift',
  parking: 'parking',
  piscina: 'pool',
  terraza: 'terrace',
  jardin: 'garden',
  trastero: 'storage room',
  aire_acondicionado: 'air conditioning',
  calefaccion: 'heating',
  amueblado: 'furnished',
  exterior: 'street-facing',
  vistas: 'views',
  portero: 'concierge',
  gimnasio: 'gym',
  domotica: 'smart home',
  mascotas: 'pets allowed',
};

/** Property type in the request language (the stored value is the Spanish key). */
export const typeLabel = (type: string) => tr(type, TYPE_EN[type] ?? type);
export const featureLabel = (f: string) => tr(f.replaceAll('_', ' '), FEATURE_EN[f] ?? f.replaceAll('_', ' '));
