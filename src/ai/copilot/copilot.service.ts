import Anthropic from '@anthropic-ai/sdk';
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth.guard.js';
import { requestLang, tr } from '../../common/i18n.js';
import { DB, type Db } from '../../db/database.js';
import { conversations, type Conversation } from '../../db/schema.js';
import { ClaudeService, FALLBACK_PARAMS, MODEL } from '../claude.service.js';
import { CopilotTools, type ToolUi } from './copilot.tools.js';

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;

export type CopilotEvent =
  | { type: 'conversation'; id: number; title: string }
  | { type: 'thinking'; delta: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; ui?: ToolUi }
  | { type: 'error'; message: string }
  | { type: 'done' };

const MAX_TURNS = 12;
/** A turn that crashed without releasing its lock frees it after this long. */
const LOCK_MS = 10 * 60_000;

/**
 * Server-side compaction: when the history approaches the trigger, the API
 * summarises the older turns and returns a `compaction` block, which is
 * stored with the assistant content like any other block. History stays
 * append-only and long conversations stay within the context window.
 */
export const COMPACTION_PARAMS = {
  betas: [...FALLBACK_PARAMS.betas, 'compact-2026-01-12'],
  fallbacks: FALLBACK_PARAMS.fallbacks,
  context_management: { edits: [{ type: 'compact_20260112' as const }] },
} satisfies Pick<
  Anthropic.Beta.Messages.MessageCreateParams,
  'betas' | 'fallbacks' | 'context_management'
>;

function nowInMadrid() {
  const now = new Date();
  const local = now.toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' });
  const tzName = new Intl.DateTimeFormat('en', {
    timeZone: 'Europe/Madrid',
    timeZoneName: 'longOffset',
  })
    .formatToParts(now)
    .find((p) => p.type === 'timeZoneName')!.value;
  const offset = tzName.replace('GMT', '') || '+00:00';
  const weekday = now.toLocaleDateString('es-ES', {
    weekday: 'long',
    timeZone: 'Europe/Madrid',
  });
  return `${weekday} ${local.replace(' ', 'T')}${offset}`;
}

function systemPrompt(agent: AuthUser) {
  return `Eres PropPilot Copilot, el asistente de IA integrado en el CRM de una inmobiliaria española. Trabajas para ${agent.name}.

Cómo trabajas:
- Consulta siempre los datos reales con las herramientas antes de afirmar nada sobre inmuebles, clientes o agenda. Nunca inventes ids, precios ni nombres.
- Puedes encadenar herramientas: p. ej. buscar un cliente, cruzarlo con la cartera y proponer visitas.
- Las acciones que modifican datos (agendar visitas, cambiar estados o precios, añadir notas) solo se ejecutan si el usuario lo pide claramente; si falta un dato (hora, cliente...) pregúntalo.
- Las tarjetas de inmuebles y clientes que devuelven las herramientas ya se muestran al usuario en la interfaz: no repitas toda la ficha, aporta análisis y siguiente paso.
- ${
    requestLang() === 'en'
      ? 'La interfaz está en inglés: responde en inglés (aunque los datos del CRM estén en español), en markdown conciso: frases cortas, listas cuando ayuden, importes con formato inglés (€450,000).'
      : 'Responde en el idioma del usuario (por defecto español), en markdown conciso: frases cortas, listas cuando ayuden, importes con formato español (450.000 €).'
  }
- Para enlazar fichas usa rutas relativas: [título](/properties/ID) o [nombre](/clients/ID).

Fecha y hora actual: ${nowInMadrid()} (Europe/Madrid).`;
}

@Injectable()
export class CopilotService {
  private readonly logger = new Logger(CopilotService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly claude: ClaudeService,
    private readonly tools: CopilotTools,
  ) {}

  list(agentId: number) {
    return this.db
      .select({
        id: conversations.id,
        title: conversations.title,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .where(eq(conversations.agentId, agentId))
      .orderBy(desc(conversations.updatedAt))
      .limit(50);
  }

  async get(agentId: number, id: number) {
    const conv = await this.find(agentId, id);
    return { id: conv.id, title: conv.title, turns: toDisplay(conv) };
  }

  async remove(agentId: number, id: number) {
    await this.db
      .delete(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.agentId, agentId)));
  }

  /** Claims a conversation for one turn; a second concurrent turn gets a 409. */
  private async lock(agentId: number, id: number): Promise<Conversation> {
    const now = new Date();
    const [conv] = await this.db
      .update(conversations)
      .set({ busyUntil: new Date(now.getTime() + LOCK_MS) })
      .where(
        and(
          eq(conversations.id, id),
          eq(conversations.agentId, agentId),
          or(isNull(conversations.busyUntil), lt(conversations.busyUntil, now)),
        ),
      )
      .returning();
    if (conv) return conv;
    await this.find(agentId, id); // 404 if it does not exist
    throw new ConflictException(
      tr(
        'El copiloto ya está respondiendo en esta conversación; espera a que termine.',
        'The copilot is already answering in this conversation; wait for it to finish.',
      ),
    );
  }

  private async find(agentId: number, id: number): Promise<Conversation> {
    const conv = await this.db.query.conversations.findFirst({
      where: and(eq(conversations.id, id), eq(conversations.agentId, agentId)),
    });
    if (!conv) throw new NotFoundException(tr('Conversación no encontrada', 'Conversation not found'));
    return conv;
  }

  async *chat(
    agent: AuthUser,
    conversationId: number | undefined,
    userText: string,
    signal: AbortSignal,
  ): AsyncGenerator<CopilotEvent> {
    const api = this.claude.api;

    const conv = conversationId
      ? await this.lock(agent.id, conversationId)
      : (
          await this.db
            .insert(conversations)
            .values({
              agentId: agent.id,
              title: userText.slice(0, 70),
              busyUntil: new Date(Date.now() + LOCK_MS),
            })
            .returning()
        )[0];
    try {
      yield* this.run(agent, conv, userText, api, signal);
    } finally {
      await this.db
        .update(conversations)
        .set({ busyUntil: null })
        .where(eq(conversations.id, conv.id));
    }
  }

  private async *run(
    agent: AuthUser,
    conv: Conversation,
    userText: string,
    api: Anthropic,
    signal: AbortSignal,
  ): AsyncGenerator<CopilotEvent> {
    yield { type: 'conversation', id: conv.id, title: conv.title };

    // History is append-only: earlier turns (and their thinking blocks) are
    // replayed exactly as the API returned them.
    const messages = conv.messages as MessageParam[];
    const toolUi = conv.toolUi;
    closeDanglingToolUse(messages);
    messages.push({ role: 'user', content: [{ type: 'text', text: userText }] });

    const save = () =>
      this.db
        .update(conversations)
        .set({ messages, toolUi, updatedAt: new Date() })
        .where(eq(conversations.id, conv.id));
    await save();

    const system = systemPrompt(agent);
    const toolDefs = this.tools.definitions();
    let jsonRetries = 0;

    try {
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const stream = api.beta.messages.stream(
          {
            model: MODEL,
            max_tokens: 64000,
            ...COMPACTION_PARAMS,
            thinking: { type: 'adaptive', display: 'summarized' },
            output_config: { effort: 'medium' },
            cache_control: { type: 'ephemeral' },
            system,
            tools: toolDefs,
            messages,
          },
          { signal },
        );

        for await (const event of stream) {
          if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
            yield { type: 'tool_start', id: event.content_block.id, name: event.content_block.name };
          } else if (event.type === 'content_block_delta') {
            if (event.delta.type === 'text_delta') yield { type: 'text', delta: event.delta.text };
            else if (event.delta.type === 'thinking_delta')
              yield { type: 'thinking', delta: event.delta.thinking };
          }
        }

        let message: Anthropic.Beta.Messages.BetaMessage;
        try {
          message = await stream.finalMessage();
          jsonRetries = 0;
        } catch (err) {
          // A tool input that is not parseable JSON: re-issue the same turn.
          if (err instanceof Anthropic.APIError || !(err instanceof Anthropic.AnthropicError) || jsonRetries++ >= 2) {
            throw err;
          }
          this.logger.warn('Unparseable tool input, retrying turn');
          continue;
        }

        messages.push({ role: 'assistant', content: message.content });
        await save();

        if (message.stop_reason === 'refusal') {
          yield { type: 'text', delta: tr('\n\n_No puedo ayudar con esta solicitud._', "\n\n_I can't help with this request._") };
          break;
        }

        const toolUses = message.content.filter(
          (b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use',
        );
        if (!toolUses.length) break;

        if (message.stop_reason === 'max_tokens') {
          // Never run a truncated tool call; close it so history stays valid.
          closeDanglingToolUse(messages);
          await save();
          yield { type: 'error', message: tr('La respuesta se cortó; reformula la petición.', 'The answer was cut off; please rephrase your request.') };
          break;
        }

        const outputs = await Promise.all(
          toolUses.map((t) => this.tools.execute(t.name, t.input, agent)),
        );
        const results: ToolResult[] = toolUses.map((t, i) => ({
          type: 'tool_result',
          tool_use_id: t.id,
          content: JSON.stringify(outputs[i].result),
          ...(outputs[i].isError && { is_error: true }),
        }));
        for (const [i, t] of toolUses.entries()) {
          const ui = outputs[i].ui;
          if (ui) toolUi[t.id] = ui;
          yield { type: 'tool_end', id: t.id, name: t.name, ok: !outputs[i].isError, ui };
        }
        messages.push({ role: 'user', content: results });
        await save();
      }
    } catch (err) {
      if (signal.aborted) return;
      closeDanglingToolUse(messages);
      await save();
      yield { type: 'error', message: this.claude.toHttp(err).message };
      return;
    }
    yield { type: 'done' };
  }
}

/** If the last assistant turn requested tools that never got results (crash,
 * abort), append error results so the next request is a valid conversation. */
export function closeDanglingToolUse(messages: MessageParam[]) {
  const last = messages.at(-1);
  if (last?.role !== 'assistant' || typeof last.content === 'string') return;
  const pending = last.content.filter((b) => b.type === 'tool_use');
  if (!pending.length) return;
  messages.push({
    role: 'user',
    content: pending.map((b) => ({
      type: 'tool_result' as const,
      tool_use_id: (b as Anthropic.Beta.Messages.BetaToolUseBlockParam).id,
      content: 'Interrumpido antes de ejecutarse.',
      is_error: true,
    })),
  });
}

export type DisplayPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; id: string; name: string; ok: boolean; ui?: unknown };

export interface DisplayTurn {
  role: 'user' | 'assistant';
  parts: DisplayPart[];
}

/** Collapses the raw API transcript into chat bubbles for the UI. */
export function toDisplay(conv: Conversation): DisplayTurn[] {
  const turns: DisplayTurn[] = [];
  const failed = new Set<string>();
  for (const m of conv.messages as MessageParam[]) {
    if (Array.isArray(m.content))
      for (const b of m.content)
        if (b.type === 'tool_result' && b.is_error) failed.add(b.tool_use_id);
  }

  for (const m of conv.messages as MessageParam[]) {
    const blocks =
      typeof m.content === 'string'
        ? [{ type: 'text' as const, text: m.content }]
        : (m.content ?? []);
    if (m.role === 'user') {
      const text = blocks
        .filter((b) => b.type === 'text')
        .map((b) => (b as { text: string }).text)
        .join('\n');
      if (text) turns.push({ role: 'user', parts: [{ type: 'text', text }] });
      continue;
    }
    let turn = turns.at(-1);
    if (turn?.role !== 'assistant') {
      turn = { role: 'assistant', parts: [] };
      turns.push(turn);
    }
    for (const b of blocks) {
      if (b.type === 'text') turn.parts.push({ type: 'text', text: b.text });
      else if (b.type === 'thinking' && b.thinking)
        turn.parts.push({ type: 'thinking', text: b.thinking });
      else if (b.type === 'tool_use')
        turn.parts.push({
          type: 'tool',
          id: b.id,
          name: b.name,
          ok: !failed.has(b.id),
          ui: conv.toolUi[b.id],
        });
    }
  }
  return turns;
}
