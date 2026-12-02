import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate limits per agent once authenticated (so one office behind a single IP
 * does not share a budget), and per IP for anonymous routes such as login.
 * Runs after AuthGuard, which sets `req.user`.
 */
@Injectable()
export class AgentThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as { id?: number } | undefined;
    return user?.id ? `agent:${user.id}` : `ip:${String(req.ip)}`;
  }
}
