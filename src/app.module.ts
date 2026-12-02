import { Controller, Get, Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AiController } from './ai/ai.controller.js';
import { AiService } from './ai/ai.service.js';
import { ClaudeService, MODEL } from './ai/claude.service.js';
import { CopilotService } from './ai/copilot/copilot.service.js';
import { CopilotTools } from './ai/copilot/copilot.tools.js';
import { AuthGuard, Public } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { ClientsController } from './clients/clients.controller.js';
import { ClientsService } from './clients/clients.service.js';
import { languageMiddleware } from './common/i18n.js';
import { AgentThrottlerGuard } from './common/throttler.guard.js';
import { DashboardService } from './dashboard/dashboard.service.js';
import { DbModule } from './db/db.module.js';
import { MatchingService } from './matching/matching.service.js';
import { PropertiesController } from './properties/properties.controller.js';
import { PropertiesService } from './properties/properties.service.js';
import { VisitsController } from './visits/visits.controller.js';
import { VisitsService } from './visits/visits.service.js';
import {
  CLIENT_STATUSES,
  CLIENT_TYPES,
  OPERATIONS,
  PROPERTY_FEATURES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  VISIT_STATUSES,
} from './db/schema.js';

@Controller()
class MetaController {
  constructor(private readonly dashboard: DashboardService) {}

  @Public()
  @Get('health')
  health() {
    return {
      ok: true,
      ai: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
      model: MODEL,
    };
  }

  @Get('meta')
  meta() {
    return {
      propertyTypes: PROPERTY_TYPES,
      operations: OPERATIONS,
      propertyStatuses: PROPERTY_STATUSES,
      propertyFeatures: PROPERTY_FEATURES,
      clientTypes: CLIENT_TYPES,
      clientStatuses: CLIENT_STATUSES,
      visitStatuses: VISIT_STATUSES,
    };
  }

  @Get('dashboard')
  stats() {
    return this.dashboard.stats();
  }
}

@Module({
  imports: [
    DbModule,
    AuthModule,
    // Default budget per agent (or per IP when anonymous); login and the AI
    // endpoints override it with stricter limits.
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: Number(process.env.RATE_LIMIT ?? 300) },
    ]),
  ],
  controllers: [
    MetaController,
    PropertiesController,
    ClientsController,
    VisitsController,
    AiController,
  ],
  providers: [
    // Order matters: authenticate first, then rate-limit per agent.
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: AgentThrottlerGuard },
    PropertiesService,
    ClientsService,
    VisitsService,
    DashboardService,
    MatchingService,
    ClaudeService,
    AiService,
    CopilotTools,
    CopilotService,
  ],
})
export class AppModule implements NestModule {
  // Every request runs in its language context (X-Lang header).
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(languageMiddleware).forRoutes('*path');
  }
}
