import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { z } from 'zod';
import { requestLang, tr } from '../common/i18n.js';

export const MODEL = process.env.CLAUDE_MODEL ?? 'claude-opus-5-5';

/** Server-side refusal fallback: if the model declines, the API re-runs the
 * request on a fallback model chosen by refusal category. */
export const FALLBACK_PARAMS = {
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',
} satisfies Pick<
  Anthropic.Beta.Messages.MessageCreateParams,
  'betas' | 'fallbacks'
>;

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

@Injectable()
export class ClaudeService {
  private readonly logger = new Logger(ClaudeService.name);
  private client?: Anthropic;

  get api(): Anthropic {
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      throw new ServiceUnavailableException(
        tr(
          'La IA no está configurada: define ANTHROPIC_API_KEY en backend/.env',
          'AI is not configured: set ANTHROPIC_API_KEY in backend/.env',
        ),
      );
    }
    this.client ??= new Anthropic();
    return this.client;
  }

  /** One-shot request whose answer is validated against a Zod schema. */
  async structured<T extends z.ZodType>(opts: {
    schema: T;
    system: string;
    content: string | Anthropic.Beta.Messages.BetaContentBlockParam[];
    effort?: Effort;
    /** Language for the free-text fields; defaults to the request language. */
    language?: string;
  }): Promise<z.infer<T>> {
    // Prompts are written in Spanish; ask for another output language explicitly.
    const language = opts.language ?? (requestLang() === 'en' ? 'inglés (English)' : undefined);
    const system = language
      ? `${opts.system}\n\nIdioma de salida: escribe todos los textos libres de la respuesta en ${language}. Los valores de los campos enumerados se mantienen exactamente como define el esquema.`
      : opts.system;
    try {
      const response = await this.api.beta.messages.parse({
        model: MODEL,
        max_tokens: 16000,
        ...FALLBACK_PARAMS,
        system,
        output_config: {
          effort: opts.effort ?? 'medium',
          format: betaZodOutputFormat(opts.schema),
        },
        messages: [{ role: 'user', content: opts.content }],
      });

      if (response.stop_reason === 'refusal') {
        throw new UnprocessableEntityException(
          tr('La IA no ha podido procesar esta solicitud.', 'The AI could not process this request.'),
        );
      }
      if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
        throw new BadGatewayException(
          tr('La respuesta de la IA llegó incompleta, inténtalo de nuevo.', 'The AI response was incomplete, please try again.'),
        );
      }
      return response.parsed_output as z.infer<T>;
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  toHttp(err: unknown): HttpException {
    if (err instanceof HttpException) return err;
    if (err instanceof Anthropic.AuthenticationError) {
      return new ServiceUnavailableException(
        tr('La clave de Claude no es válida (ANTHROPIC_API_KEY).', 'The Claude API key is not valid (ANTHROPIC_API_KEY).'),
      );
    }
    if (err instanceof Anthropic.RateLimitError) {
      return new HttpException(
        tr('Límite de uso de la IA alcanzado, espera unos segundos.', 'AI rate limit reached, wait a few seconds.'),
        429,
      );
    }
    if (err instanceof Anthropic.APIError) {
      this.logger.error(`Claude API ${err.status}: ${err.message}`);
      return new BadGatewayException(tr('Error al contactar con la IA.', 'Could not reach the AI.'));
    }
    this.logger.error(err);
    return new BadGatewayException(tr('Error inesperado en la IA.', 'Unexpected AI error.'));
  }
}
