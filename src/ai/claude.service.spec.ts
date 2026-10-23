import Anthropic from '@anthropic-ai/sdk';
import { HttpException, Logger } from '@nestjs/common';
import { z } from 'zod';
import { ClaudeService, FALLBACK_PARAMS, MODEL } from './claude.service.js';

const schema = z.object({ answer: z.string() });
const opts = { schema, system: 'sys', content: 'hola' };

/** ClaudeService whose SDK client is replaced by a stub `parse` call. */
function withParse(parse: (params: unknown) => Promise<unknown>) {
  const service = new ClaudeService();
  Object.defineProperty(service, 'api', { get: () => ({ beta: { messages: { parse } } }) });
  return service;
}

const status = (p: Promise<unknown>) =>
  p.then(
    () => 0,
    (err: HttpException) => err.getStatus(),
  );

describe('ClaudeService', () => {
  const saved = { key: process.env.ANTHROPIC_API_KEY, token: process.env.ANTHROPIC_AUTH_TOKEN };
  afterEach(() => {
    process.env.ANTHROPIC_API_KEY = saved.key;
    process.env.ANTHROPIC_AUTH_TOKEN = saved.token;
  });

  it('answers 503 with a setup hint when no API key is configured', () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    const service = new ClaudeService();
    expect(() => service.api).toThrow(/ANTHROPIC_API_KEY/);
    try {
      void service.api;
    } catch (err) {
      expect((err as HttpException).getStatus()).toBe(503);
    }
  });

  it('sends model, refusal fallback and structured output format', async () => {
    const parse = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', parsed_output: { answer: 'sí' } });
    await expect(withParse(parse).structured({ ...opts, effort: 'low' })).resolves.toEqual({ answer: 'sí' });
    const params = parse.mock.calls[0][0];
    expect(params).toMatchObject({
      model: MODEL,
      ...FALLBACK_PARAMS,
      system: 'sys',
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: 'hola' }],
    });
    expect(params.output_config.format).toBeDefined();
  });

  it('asks for English output when the request is in English', async () => {
    const { withLang } = await import('../common/i18n.js');
    const parse = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', parsed_output: { answer: 'yes' } });
    const service = withParse(parse);
    await service.structured(opts);
    await withLang('en', () => service.structured(opts));
    await withLang('en', () => service.structured({ ...opts, language: 'alemán' }));
    const systems = parse.mock.calls.map((c) => c[0].system as string);
    expect(systems[0]).toBe('sys');
    expect(systems[1]).toContain('inglés (English)');
    expect(systems[2]).toContain('alemán');
  });

  it('maps a refusal to 422 and a truncated answer to 502', async () => {
    const refusal = withParse(async () => ({ stop_reason: 'refusal', parsed_output: null }));
    const truncated = withParse(async () => ({ stop_reason: 'max_tokens', parsed_output: null }));
    expect(await status(refusal.structured(opts))).toBe(422);
    expect(await status(truncated.structured(opts))).toBe(502);
  });

  it('translates SDK errors into HTTP errors', () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const service = new ClaudeService();
    const headers = new Headers();
    const cases: [unknown, number][] = [
      [new Anthropic.AuthenticationError(401, {}, 'bad key', headers), 503],
      [new Anthropic.RateLimitError(429, {}, 'slow down', headers), 429],
      [new Anthropic.InternalServerError(529, {}, 'overloaded', headers), 502],
      [new Error('boom'), 502],
    ];
    for (const [err, code] of cases) expect(service.toHttp(err).getStatus()).toBe(code);
    const own = new HttpException('x', 418);
    expect(service.toHttp(own)).toBe(own);
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
  });
});
