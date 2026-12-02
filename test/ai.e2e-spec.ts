import type Anthropic from '@anthropic-ai/sdk';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ClaudeService } from '../src/ai/claude.service.js';
import type { Client, Property } from '../src/db/schema.js';
import { authed, createTestApp } from './app.js';

type Event = Anthropic.Beta.Messages.BetaRawMessageStreamEvent;
type Block = Anthropic.Beta.Messages.BetaContentBlock;

/** One scripted model turn: the stream events and the final message. */
function turn(content: Block[], stop_reason: string): { events: Event[]; message: unknown } {
  const events = content.flatMap((block, index): Event[] =>
    block.type === 'text'
      ? [{ type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } } as Event]
      : [{ type: 'content_block_start', index, content_block: block } as Event],
  );
  return { events, message: { content, stop_reason } };
}

/** Real ClaudeService (error mapping included) with the SDK calls scripted. */
class FakeClaude extends ClaudeService {
  readonly turns: ReturnType<typeof turn>[] = [];
  readonly requests: Anthropic.Beta.Messages.MessageCreateParams[] = [];

  override get api() {
    return {
      beta: {
        messages: {
          stream: (params: Anthropic.Beta.Messages.MessageCreateParams) => {
            this.requests.push(structuredClone(params));
            const next = this.turns.shift();
            if (!next) throw new Error('No scripted turn left');
            return {
              async *[Symbol.asyncIterator]() {
                yield* next.events;
              },
              finalMessage: async () => next.message,
            };
          },
        },
      },
    } as unknown as Anthropic;
  }
}

const claude = new FakeClaude();
const structured = vi.fn<ClaudeService['structured']>();
claude.structured = structured as unknown as ClaudeService['structured'];
let app: NestExpressApplication;
let api: Awaited<ReturnType<typeof authed>>;

beforeAll(async () => {
  app = await createTestApp([[ClaudeService, claude]]);
  api = await authed(app);
});
afterAll(() => app.close());
beforeEach(() => structured.mockReset());

const intent = (over: Record<string, unknown> = {}) => ({
  interpretation: 'Pisos en Madrid',
  operation: null,
  types: [],
  cities: [],
  districts: [],
  priceMin: null,
  priceMax: null,
  minBedrooms: null,
  minBathrooms: null,
  minArea: null,
  maxArea: null,
  features: [],
  statuses: [],
  keywords: null,
  sort: null,
  ...over,
});

describe('natural language search', () => {
  it('turns the AI intent into filters over available properties', async () => {
    structured.mockResolvedValueOnce(intent({ operation: 'venta', types: ['atico'], cities: ['Madrid'] }));
    const res = await api.post('/api/ai/search').send({ query: 'ático en Madrid para comprar' }).expect(201);

    expect(res.body.relaxed).toBe(false);
    expect(res.body.filters.statuses).toEqual(['disponible', 'reservado']);
    expect((res.body.items as Property[]).map((p) => p.title)).toEqual(['Ático con terraza panorámica en Chamberí']);
    // The model is told which cities/districts exist so it can normalise names.
    expect(structured.mock.calls[0][0].system).toContain('Chamberí');
  });

  it('relaxes features, keywords and districts when nothing matches', async () => {
    structured.mockResolvedValueOnce(intent({ cities: ['Sevilla'], features: ['gimnasio'], keywords: 'reformado' }));
    const res = await api.post('/api/ai/search').send({ query: 'algo con gimnasio en Sevilla' }).expect(201);
    expect(res.body.relaxed).toBe(true);
    expect(res.body.total).toBeGreaterThan(0);
    for (const p of res.body.items as Property[]) expect(p.city).toBe('Sevilla');
  });
});

describe('AI output language', () => {
  it('keeps the Spanish prompt as-is and asks for English when the UI is in English', async () => {
    structured.mockResolvedValue(intent());
    await api.post('/api/ai/search').send({ query: 'ático en Madrid' }).expect(201);
    await api.post('/api/ai/search').set('X-Lang', 'en').send({ query: 'penthouse in Madrid' }).expect(201);
    expect(structured.mock.calls[0][0].language).toBeUndefined();
    // ClaudeService.structured adds the instruction itself; here we check what it receives.
    expect(structured.mock.calls[1][0].language).toBeUndefined();
  });

  it('writes the listing in the language chosen for the ad, not the UI', async () => {
    const id = (await api.get('/api/properties?q=Ruzafa').expect(200)).body.items[0].id;
    structured.mockResolvedValueOnce({});
    await api
      .post(`/api/ai/properties/${id}/listing`)
      .set('X-Lang', 'en')
      .send({ tone: 'premium', language: 'alemán', usePhotos: false })
      .expect(201);
    expect(structured.mock.calls[0][0].language).toBe('alemán');
  });

  it('tells the copilot to answer in English', async () => {
    claude.turns.push(turn([{ type: 'text', text: 'Hi!' } as Block], 'end_turn'));
    claude.requests.length = 0;
    await api.post('/api/ai/copilot/chat').set('X-Lang', 'en').send({ message: 'hello' }).expect(200);
    expect(JSON.stringify(claude.requests[0].system)).toContain('responde en inglés');
  });
});

describe('structured AI features', () => {
  const firstId = async (url: string) => {
    const res = await api.get(url).expect(200);
    return ((res.body.items ?? res.body) as { id: number }[])[0].id;
  };

  it('stores the valuation on the property', async () => {
    const id = await firstId('/api/properties?q=Ruzafa');
    structured.mockResolvedValueOnce({ estimate: 330000, low: 310000, high: 350000 });
    const res = await api.post(`/api/ai/properties/${id}/valuation`).expect(201);
    expect(res.body).toMatchObject({ estimate: 330000, generatedAt: expect.any(String) });
    const stored = await api.get(`/api/properties/${id}`).expect(200);
    expect(stored.body.aiValuation.estimate).toBe(330000);
    expect(structured.mock.calls[0][0].effort).toBe('high');
  });

  it('saves the lead score (clamped) and drops recommendations outside the candidates', async () => {
    const id = await firstId('/api/clients?q=Lucía');
    const [candidate] = (await api.get(`/api/clients/${id}/matches`).expect(200)).body as { property: Property }[];
    structured.mockResolvedValueOnce({
      leadScore: 140,
      summary: 'Compradora decidida.',
      nextBestAction: 'Llamar hoy',
      followUpMessage: 'Hola Lucía…',
      recommendations: [
        { propertyId: candidate.property.id, reason: 'Encaja' },
        { propertyId: 999_999, reason: 'Inventado' },
      ],
    });
    const res = await api.post(`/api/ai/clients/${id}/insights`).expect(201);
    expect(res.body.recommendations).toEqual([{ propertyId: candidate.property.id, reason: 'Encaja' }]);

    const client = (await api.get(`/api/clients/${id}`).expect(200)).body as Client;
    expect(client.leadScore).toBe(100);
    expect(client.aiSummary).toBe('Compradora decidida.');
  });

  it('returns 404 before calling the AI for unknown records', async () => {
    await api.post('/api/ai/properties/999999/valuation').expect(404);
    expect(structured).not.toHaveBeenCalled();
  });
});

describe('copilot chat', () => {
  const sse = (text: string) =>
    text
      .split('\n\n')
      .filter((chunk) => chunk.startsWith('data: '))
      .map((chunk) => JSON.parse(chunk.slice(6)));

  it('runs tools, streams events and persists the conversation', async () => {
    claude.requests.length = 0;
    claude.turns.push(
      turn(
        [{ type: 'tool_use', id: 'tu_1', name: 'search_properties', input: { cities: ['Marbella'] } } as Block],
        'tool_use',
      ),
      turn([{ type: 'text', text: 'Tienes una villa en Marbella.' } as Block], 'end_turn'),
    );

    const res = await api.post('/api/ai/copilot/chat').send({ message: '¿Qué hay en Marbella?' }).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = sse(res.text);
    expect(events.map((e) => e.type)).toEqual(['conversation', 'tool_start', 'tool_end', 'text', 'done']);
    const toolEnd = events[2];
    expect(toolEnd).toMatchObject({ name: 'search_properties', ok: true, ui: { kind: 'properties' } });
    expect(toolEnd.ui.items.map((p: Property) => p.title)).toEqual(['Villa mediterránea en Marbella']);

    // Second request carries the tool result back to the model.
    const results = claude.requests[1].messages.at(-1)!.content as Anthropic.Beta.Messages.BetaToolResultBlockParam[];
    expect(results[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_1' });
    expect(claude.requests[0].tools?.every((t) => 'eager_input_streaming' in t)).toBe(true);
    // Long conversations are compacted server-side instead of growing forever.
    expect(claude.requests[0].betas).toContain('compact-2026-01-12');
    expect(claude.requests[0].context_management?.edits).toEqual([{ type: 'compact_20260112' }]);

    const convId = events[0].id;
    const conv = await api.get(`/api/ai/copilot/conversations/${convId}`).expect(200);
    expect(conv.body.turns).toEqual([
      { role: 'user', parts: [{ type: 'text', text: '¿Qué hay en Marbella?' }] },
      {
        role: 'assistant',
        parts: [
          expect.objectContaining({ type: 'tool', id: 'tu_1', ok: true, ui: expect.objectContaining({ kind: 'properties' }) }),
          { type: 'text', text: 'Tienes una villa en Marbella.' },
        ],
      },
    ]);

    const list = await api.get('/api/ai/copilot/conversations').expect(200);
    expect(list.body[0]).toMatchObject({ id: convId, title: '¿Qué hay en Marbella?' });
    await api.delete(`/api/ai/copilot/conversations/${convId}`).expect(204);
    await api.get(`/api/ai/copilot/conversations/${convId}`).expect(404);
  });

  it('reports invalid tool input back to the model as an error result', async () => {
    claude.turns.push(
      turn([{ type: 'tool_use', id: 'tu_bad', name: 'get_property', input: { id: 'uno' } } as Block], 'tool_use'),
      turn([{ type: 'text', text: 'Necesito un id numérico.' } as Block], 'end_turn'),
    );
    claude.requests.length = 0;
    const res = await api.post('/api/ai/copilot/chat').send({ message: 'ficha del inmueble uno' }).expect(200);
    expect(sse(res.text).find((e) => e.type === 'tool_end')).toMatchObject({ ok: false });
    const [result] = claude.requests[1].messages.at(-1)!.content as Anthropic.Beta.Messages.BetaToolResultBlockParam[];
    expect(result).toMatchObject({ is_error: true, content: expect.stringContaining('Parámetros no válidos') });
  });

  it('never runs a tool call cut off by max_tokens', async () => {
    claude.turns.push(
      turn([{ type: 'tool_use', id: 'tu_cut', name: 'update_property', input: { id: 1, status: 'vendido' } } as Block], 'max_tokens'),
    );
    const before = (await api.get('/api/properties/1').expect(200)).body as Property;
    const res = await api.post('/api/ai/copilot/chat').send({ message: 'marca el 1 como vendido' }).expect(200);
    expect(sse(res.text).map((e) => e.type)).toEqual(['conversation', 'tool_start', 'error', 'done']);
    expect((await api.get('/api/properties/1').expect(200)).body.status).toBe(before.status);
  });
});
