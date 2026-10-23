import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentAgent, type AuthUser } from '../auth/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AiService } from './ai.service.js';
import { CopilotService } from './copilot/copilot.service.js';

const SearchSchema = z.object({ query: z.string().trim().min(2).max(500) });
const ExtractSchema = z.object({ text: z.string().trim().min(10).max(20000) });
const ListingSchema = z.object({
  tone: z.enum(['premium', 'cercano', 'inversor', 'familiar']).default('premium'),
  language: z.string().default('español'),
  usePhotos: z.boolean().default(true),
});
const PitchSchema = z.object({
  propertyId: z.number().int(),
  clientId: z.number().int(),
  channel: z.enum(['whatsapp', 'email']).default('whatsapp'),
});
const ChatSchema = z.object({
  conversationId: z.number().int().optional(),
  message: z.string().trim().min(1).max(8000),
});

@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly copilot: CopilotService,
  ) {}

  @Post('search')
  search(@Body(new ZodValidationPipe(SearchSchema)) body: z.infer<typeof SearchSchema>) {
    return this.ai.naturalSearch(body.query);
  }

  @Post('extract-property')
  extract(@Body(new ZodValidationPipe(ExtractSchema)) body: z.infer<typeof ExtractSchema>) {
    return this.ai.extractProperty(body.text);
  }

  @Post('properties/:id/listing')
  listing(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(ListingSchema)) body: z.infer<typeof ListingSchema>,
  ) {
    return this.ai.generateListing(id, body);
  }

  @Post('properties/:id/valuation')
  valuation(@Param('id', ParseIntPipe) id: number) {
    return this.ai.valuation(id);
  }

  @Post('clients/:id/insights')
  insights(@Param('id', ParseIntPipe) id: number) {
    return this.ai.clientInsights(id);
  }

  @Post('pitch')
  pitch(
    @Body(new ZodValidationPipe(PitchSchema)) body: z.infer<typeof PitchSchema>,
    @CurrentAgent() agent: AuthUser,
  ) {
    return this.ai.pitch(body.propertyId, body.clientId, body.channel, agent.name);
  }

  @Post('briefing')
  briefing(@CurrentAgent() agent: AuthUser) {
    return this.ai.briefing(agent.name);
  }

  @Get('copilot/conversations')
  conversations(@CurrentAgent() agent: AuthUser) {
    return this.copilot.list(agent.id);
  }

  @Get('copilot/conversations/:id')
  conversation(@Param('id', ParseIntPipe) id: number, @CurrentAgent() agent: AuthUser) {
    return this.copilot.get(agent.id, id);
  }

  @Delete('copilot/conversations/:id')
  @HttpCode(204)
  deleteConversation(@Param('id', ParseIntPipe) id: number, @CurrentAgent() agent: AuthUser) {
    return this.copilot.remove(agent.id, id);
  }

  /** Server-sent events over POST: one `data:` JSON line per CopilotEvent. */
  @Post('copilot/chat')
  async chat(
    @Body(new ZodValidationPipe(ChatSchema)) body: z.infer<typeof ChatSchema>,
    @CurrentAgent() agent: AuthUser,
    @Res() res: Response,
  ) {
    // `res` (not `req`) tells us the client left: Node marks the request as
    // destroyed as soon as its body has been read.
    const abort = new AbortController();
    res.on('close', () => abort.abort());

    // Fail before opening the stream if the AI is not configured.
    let events: AsyncGenerator<unknown>;
    try {
      events = this.copilot.chat(agent, body.conversationId, body.message, abort.signal);
      const first = await events.next();
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (!first.done) res.write(`data: ${JSON.stringify(first.value)}\n\n`);
    } catch (err) {
      const status = (err as { getStatus?: () => number }).getStatus?.() ?? 500;
      res.status(status).json({ message: (err as Error).message });
      return;
    }

    for await (const event of events) {
      if (abort.signal.aborted) break;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    res.end();
  }
}
