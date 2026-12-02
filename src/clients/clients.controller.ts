import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import { CurrentAgent, type AuthUser } from '../auth/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { MatchingService } from '../matching/matching.service.js';
import {
  ClientFiltersSchema,
  ClientInputSchema,
  ClientPatchSchema,
  ClientsService,
  type ClientFilters,
} from './clients.service.js';

@Controller('clients')
export class ClientsController {
  constructor(
    private readonly clients: ClientsService,
    private readonly matching: MatchingService,
  ) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(ClientFiltersSchema)) filters: ClientFilters,
  ) {
    return this.clients.list(filters);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.clients.get(id);
  }

  @Get(':id/matches')
  matches(@Param('id', ParseIntPipe) id: number) {
    return this.matching.propertiesForClient(id);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(ClientInputSchema))
    body: z.infer<typeof ClientInputSchema>,
    @CurrentAgent() agent: AuthUser,
  ) {
    return this.clients.create(body, agent.id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(ClientPatchSchema))
    body: z.infer<typeof ClientPatchSchema>,
  ) {
    return this.clients.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseIntPipe) id: number, @CurrentAgent() agent: AuthUser) {
    return this.clients.remove(id, agent);
  }
}
