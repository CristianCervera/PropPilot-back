import type Anthropic from '@anthropic-ai/sdk';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { ClientsService } from '../clients/clients.service.js';
import { readUpload } from '../common/uploads.js';
import { DashboardService } from '../dashboard/dashboard.service.js';
import { DB, type Db } from '../db/database.js';
import {
  PROPERTY_FEATURES,
  properties,
  type Property,
  type PropertyStatus,
} from '../db/schema.js';
import { MatchingService } from '../matching/matching.service.js';
import { PropertiesService } from '../properties/properties.service.js';
import type { PropertyFilters } from '../properties/property-filters.js';
import { VisitsService } from '../visits/visits.service.js';
import {
  BriefingSchema,
  ClientInsightsSchema,
  ListingSchema,
  PitchSchema,
  PropertyDraftSchema,
  SearchIntentSchema,
  ValuationSchema,
} from './ai.schemas.js';
import { ClaudeService } from './claude.service.js';

type ContentBlock = Anthropic.Beta.Messages.BetaContentBlockParam;

const today = () =>
  new Date().toLocaleDateString('es-ES', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

/** Compact JSON view of a property for prompts (drops images/ids noise). */
export function propertyForPrompt(p: Property) {
  return {
    id: p.id,
    referencia: p.reference,
    titulo: p.title,
    tipo: p.type,
    operacion: p.operation,
    estado: p.status,
    precio: p.price,
    m2: p.area,
    dormitorios: p.bedrooms,
    banos: p.bathrooms,
    planta: p.floor,
    año: p.yearBuilt,
    certificado: p.energyRating,
    extras: p.features,
    direccion: p.address,
    ciudad: p.city,
    barrio: p.district,
    descripcion: p.description,
  };
}

@Injectable()
export class AiService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly claude: ClaudeService,
    private readonly propertiesService: PropertiesService,
    private readonly clientsService: ClientsService,
    private readonly visitsService: VisitsService,
    private readonly matching: MatchingService,
    private readonly dashboard: DashboardService,
  ) {}

  async naturalSearch(query: string) {
    const locations = await this.propertiesService.locations();
    const intent = await this.claude.structured({
      schema: SearchIntentSchema,
      effort: 'low',
      system: `Traduces búsquedas inmobiliarias en lenguaje natural a filtros estructurados para la cartera de una inmobiliaria española.
- Precios en euros; "300k" = 300000; en alquiler el precio es mensual.
- Normaliza ciudades y barrios a los nombres exactos de esta lista cuando correspondan: ${JSON.stringify(locations)}.
- "piso" incluye también ático y dúplex solo si el usuario no es específico; "casa" puede incluir chalet.
- Si no se mencionan estados, deja statuses vacío.
- Usa keywords solo para términos que no encajen en ningún filtro (p. ej. "reformado").`,
      content: query,
    });

    const filters: PropertyFilters = {
      operation: intent.operation ?? undefined,
      types: intent.types,
      cities: intent.cities,
      districts: intent.districts,
      priceMin: intent.priceMin ?? undefined,
      priceMax: intent.priceMax ?? undefined,
      minBedrooms: intent.minBedrooms ?? undefined,
      minBathrooms: intent.minBathrooms ?? undefined,
      minArea: intent.minArea ?? undefined,
      maxArea: intent.maxArea ?? undefined,
      features: intent.features,
      statuses: intent.statuses.length
        ? intent.statuses
        : (['disponible', 'reservado'] satisfies PropertyStatus[]),
      q: intent.keywords ?? undefined,
      sort: intent.sort ?? undefined,
    };

    let result = await this.propertiesService.list(filters);
    let relaxed = false;
    if (result.total === 0 && (filters.features?.length || filters.q || filters.districts?.length)) {
      relaxed = true;
      result = await this.propertiesService.list({
        ...filters,
        features: [],
        q: undefined,
        districts: [],
      });
    }
    return { interpretation: intent.interpretation, filters, relaxed, ...result };
  }

  extractProperty(text: string) {
    return this.claude.structured({
      schema: PropertyDraftSchema,
      effort: 'low',
      system: `Extraes la ficha de un inmueble a partir de notas libres de un agente, emails de propietarios o anuncios copiados.
Solo rellena lo que el texto dice o implica claramente; deja null lo desconocido. Extras disponibles: ${PROPERTY_FEATURES.join(', ')}.
El título debe ser atractivo y breve (máx. 60 caracteres) en español.`,
      content: text,
    });
  }

  async generateListing(
    propertyId: number,
    opts: { tone: string; language: string; usePhotos: boolean },
  ) {
    const property = await this.propertiesService.get(propertyId);
    const content: ContentBlock[] = [];
    if (opts.usePhotos) content.push(...(await this.imageBlocks(property.images, 4)));
    content.push({
      type: 'text',
      text: `Datos del inmueble:\n${JSON.stringify(propertyForPrompt(property), null, 2)}\n\nTono: ${opts.tone}. Idioma de salida: ${opts.language}.`,
    });

    return this.claude.structured({
      schema: ListingSchema,
      effort: 'medium',
      language: opts.language,
      system: `Eres copywriter senior de una inmobiliaria boutique. Escribes anuncios que venden sin exagerar: concretos, sensoriales y honestos.
- description: 3-4 párrafos cortos, sin emojis, sin inventar datos que no estén en la ficha o se vean en las fotos.
- highlights: 4-6 puntos fuertes muy breves.
- socialPost: publicación para Instagram con 2-3 emojis y hashtags locales.
- seoKeywords: 6-8 búsquedas que haría un comprador real.
- photoInsights: si hay fotos, qué transmiten y qué foto falta o mejorarías; si no hay, lista vacía.`,
      content,
    });
  }

  async valuation(propertyId: number) {
    const property = await this.propertiesService.get(propertyId);
    const comparables = await this.db
      .select()
      .from(properties)
      .where(
        and(
          eq(properties.operation, property.operation),
          eq(properties.city, property.city),
          ne(properties.id, property.id),
        ),
      );
    const toRow = (p: Property) => ({
      ...propertyForPrompt(p),
      descripcion: undefined,
      precioM2: Math.round(p.price / Math.max(p.area, 1)),
    });

    const result = await this.claude.structured({
      schema: ValuationSchema,
      effort: 'high',
      system: `Eres tasador inmobiliario experto en el mercado español. Estima el valor de mercado ${property.operation === 'alquiler' ? 'de la renta mensual' : 'de venta'} del inmueble.
Combina los comparables internos de la cartera con tu conocimiento general de precios por zona, ajustando por estado, planta, extras, eficiencia y antigüedad.
Sé prudente: si hay pocos comparables, baja la confianza y amplía el rango. verdict compara el precio publicado con tu estimación. Todo en español.`,
      content: `Inmueble a valorar:\n${JSON.stringify(toRow(property), null, 2)}\n\nComparables en ${property.city} (${comparables.length}):\n${JSON.stringify(comparables.map(toRow), null, 2)}`,
    });

    const aiValuation = { ...result, generatedAt: new Date().toISOString() };
    await this.db
      .update(properties)
      .set({ aiValuation })
      .where(eq(properties.id, propertyId));
    return aiValuation;
  }

  async clientInsights(clientId: number) {
    const client = await this.clientsService.get(clientId);
    const matches = await this.matching.propertiesForClient(clientId, 6);

    const insights = await this.claude.structured({
      schema: ClientInsightsSchema,
      effort: 'medium',
      system: `Eres director comercial de una inmobiliaria. Analizas un lead para que el agente sepa exactamente qué hacer hoy.
- leadScore 0-100 según intención, presupuesto realista, urgencia, interacción y encaje con la cartera.
- nextBestAction: una acción concreta y accionable.
- followUpMessage: mensaje de WhatsApp listo para enviar, cercano y profesional, firmado como el agente.
- recommendations: solo ids de los inmuebles candidatos proporcionados, con el motivo personalizado.
Hoy es ${today()}.`,
      content: JSON.stringify(
        {
          cliente: {
            nombre: client.name,
            tipo: client.type,
            estado: client.status,
            origen: client.source,
            presupuesto: [client.budgetMin, client.budgetMax],
            preferencias: client.preferences,
            notas: client.notes,
            alta: client.createdAt,
          },
          visitas: client.visits.map((v) => ({
            inmueble: v.property.title,
            fecha: v.scheduledAt,
            estado: v.status,
            notas: v.notes,
            feedback: v.feedback,
          })),
          candidatos: matches.map((m) => ({
            ...propertyForPrompt(m.property),
            descripcion: undefined,
            encaje: m.score,
            motivos: m.reasons,
            pegas: m.mismatches,
          })),
        },
        null,
        2,
      ),
    });

    const candidateIds = new Set(matches.map((m) => m.property.id));
    insights.recommendations = insights.recommendations.filter((r) =>
      candidateIds.has(r.propertyId),
    );
    await this.clientsService.update(clientId, {
      leadScore: Math.max(0, Math.min(100, insights.leadScore)),
      aiSummary: insights.summary,
    });
    return insights;
  }

  async pitch(
    propertyId: number,
    clientId: number,
    channel: 'whatsapp' | 'email',
    agentName: string,
  ) {
    const [property, client] = await Promise.all([
      this.propertiesService.get(propertyId),
      this.clientsService.get(clientId),
    ]);
    return this.claude.structured({
      schema: PitchSchema,
      effort: 'low',
      system: `Redactas mensajes comerciales personalizados de un agente inmobiliario a un cliente concreto.
Conecta el inmueble con lo que el cliente busca (usa sus notas y preferencias), propone siguiente paso (visita) y sé breve.
${channel === 'whatsapp' ? 'Formato WhatsApp: máximo 90 palabras, 1-2 emojis como mucho, subject = null.' : 'Formato email: asunto atractivo y cuerpo de 120-180 palabras.'}
Firma como ${agentName}.`,
      content: JSON.stringify({
        cliente: {
          nombre: client.name,
          preferencias: client.preferences,
          presupuesto: [client.budgetMin, client.budgetMax],
          notas: client.notes,
        },
        inmueble: propertyForPrompt(property),
      }),
    });
  }

  async briefing(agentName: string) {
    const stats = await this.dashboard.stats();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + 86400000);
    const todayVisits = await this.visitsService.list({ from: start, to: end });

    return this.claude.structured({
      schema: BriefingSchema,
      effort: 'low',
      system: `Preparas el briefing matinal de ${agentName}, agente inmobiliario. Hoy es ${today()}.
headline: una frase motivadora y concreta. summary: 2-3 frases con lo esencial del día en markdown ligero (negritas permitidas).
priorities: 3-5 tareas ordenadas por impacto, cada una con su propertyId/clientId cuando aplique (usa solo ids presentes en los datos).`,
      content: JSON.stringify({
        kpis: stats.kpis,
        visitasHoy: todayVisits.map((v) => ({
          hora: v.scheduledAt,
          inmueble: { id: v.property.id, titulo: v.property.title },
          cliente: { id: v.client.id, nombre: v.client.name },
          notas: v.notes,
        })),
        proximasVisitas: stats.upcomingVisits.map((v) => ({
          fecha: v.scheduledAt,
          inmueble: { id: v.property.id, titulo: v.property.title },
          cliente: { id: v.client.id, nombre: v.client.name },
        })),
        leadsCalientes: stats.hotLeads.map((c) => ({
          id: c.id,
          nombre: c.name,
          estado: c.status,
          score: c.leadScore,
          notas: c.notes,
        })),
        inmueblesSinVisitas: stats.staleListings,
        embudo: stats.clientPipeline,
      }),
    });
  }

  /** Turns stored image URLs into vision blocks (remote by URL, uploads inline). */
  private async imageBlocks(urls: string[], max: number): Promise<ContentBlock[]> {
    const blocks: ContentBlock[] = [];
    for (const url of urls.slice(0, max)) {
      if (url.startsWith('/uploads/')) {
        const file = await readUpload(url);
        if (file)
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: file.mediaType, data: file.data },
          });
      } else if (url.startsWith('https://')) {
        blocks.push({ type: 'image', source: { type: 'url', url } });
      }
    }
    return blocks;
  }
}
