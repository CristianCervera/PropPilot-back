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
import {
  VisitFiltersSchema,
  VisitInputSchema,
  VisitPatchSchema,
  VisitsService,
  type VisitFilters,
} from './visits.service.js';

@Controller('visits')
export class VisitsController {
  constructor(private readonly visits: VisitsService) {}

  @Get()
  list(@Query(new ZodValidationPipe(VisitFiltersSchema)) filters: VisitFilters) {
    return this.visits.list(filters);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(VisitInputSchema))
    body: z.infer<typeof VisitInputSchema>,
    @CurrentAgent() agent: AuthUser,
  ) {
    return this.visits.create(body, agent.id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(VisitPatchSchema))
    body: z.infer<typeof VisitPatchSchema>,
  ) {
    return this.visits.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseIntPipe) id: number, @CurrentAgent() agent: AuthUser) {
    return this.visits.remove(id, agent);
  }
}
