import type Anthropic from '@anthropic-ai/sdk';
import type { Conversation } from '../../db/schema.js';
import { closeDanglingToolUse, toDisplay } from './copilot.service.js';

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;

describe('closeDanglingToolUse', () => {
  it('answers unanswered tool calls with error results', () => {
    const messages: MessageParam[] = [
      { role: 'user', content: 'agenda una visita' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Voy.' },
          { type: 'tool_use', id: 't1', name: 'schedule_visit', input: {} },
          { type: 'tool_use', id: 't2', name: 'get_client', input: {} },
        ],
      },
    ];
    closeDanglingToolUse(messages);
    expect(messages).toHaveLength(3);
    expect(messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 't1', content: 'Interrumpido antes de ejecutarse.', is_error: true },
        { type: 'tool_result', tool_use_id: 't2', content: 'Interrumpido antes de ejecutarse.', is_error: true },
      ],
    });
  });

  it('leaves complete conversations untouched', () => {
    const messages: MessageParam[] = [
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: [{ type: 'text', text: '¡Hola!' }] },
    ];
    closeDanglingToolUse(messages);
    expect(messages).toHaveLength(2);
    closeDanglingToolUse([]);
  });
});

describe('toDisplay', () => {
  it('folds the API transcript into user/assistant bubbles with tool cards', () => {
    const conv = {
      messages: [
        { role: 'user', content: '¿Qué áticos hay?' },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'Buscar áticos', signature: 's' },
            { type: 'tool_use', id: 'a', name: 'search_properties', input: { types: ['atico'] } },
            { type: 'tool_use', id: 'b', name: 'get_property', input: { id: 999 } },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'a', content: '[]' },
            { type: 'tool_result', tool_use_id: 'b', content: 'no existe', is_error: true },
          ],
        },
        { role: 'assistant', content: [{ type: 'text', text: 'Hay 2 áticos.' }] },
      ],
      toolUi: { a: { kind: 'properties', items: [] } },
    } as unknown as Conversation;

    expect(toDisplay(conv)).toEqual([
      { role: 'user', parts: [{ type: 'text', text: '¿Qué áticos hay?' }] },
      {
        role: 'assistant',
        parts: [
          { type: 'thinking', text: 'Buscar áticos' },
          { type: 'tool', id: 'a', name: 'search_properties', ok: true, ui: { kind: 'properties', items: [] } },
          { type: 'tool', id: 'b', name: 'get_property', ok: false, ui: undefined },
          { type: 'text', text: 'Hay 2 áticos.' },
        ],
      },
    ]);
  });
});
