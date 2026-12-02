import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { CookieOptions, Request, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { tr } from '../common/i18n.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DB, type Db } from '../db/database.js';
import { agents, sessions, type Agent } from '../db/schema.js';
import { CurrentAgent, Public, type AuthUser } from './auth.guard.js';
import {
  ACCESS_COOKIE,
  ACCESS_TTL_SECONDS,
  cookieSecure,
  jwtSecret,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  REFRESH_TTL_DAYS,
} from './config.js';
import { verifyPassword } from './password.js';

const LoginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

const LOGIN_LIMIT = Number(process.env.LOGIN_RATE_LIMIT ?? 10);

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const toUser = (agent: Agent): AuthUser => ({
  id: agent.id,
  email: agent.email,
  name: agent.name,
  role: agent.role,
});

interface Tokens {
  access: string;
  refresh: string;
  user: AuthUser;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string): Promise<Tokens> {
    const agent = await this.db.query.agents.findFirst({
      where: eq(agents.email, email.toLowerCase()),
    });
    if (!agent || !(await verifyPassword(password, agent.passwordHash))) {
      throw new UnauthorizedException(tr('Credenciales incorrectas', 'Invalid email or password'));
    }
    // Housekeeping: drop this agent's expired sessions.
    await this.db
      .delete(sessions)
      .where(and(eq(sessions.agentId, agent.id), lt(sessions.expiresAt, new Date())));
    return this.issue(agent);
  }

  /** Rotates a refresh token: the old one stops working as soon as it is used. */
  async refresh(token: string | undefined): Promise<Tokens> {
    if (!token) throw new UnauthorizedException();
    const [session] = await this.db
      .delete(sessions)
      .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())))
      .returning();
    if (!session) throw new UnauthorizedException();
    // Re-read the agent so role/name changes and deleted accounts take effect.
    const agent = await this.db.query.agents.findFirst({ where: eq(agents.id, session.agentId) });
    if (!agent) throw new UnauthorizedException();
    return this.issue(agent);
  }

  async logout(token: string | undefined) {
    if (token) await this.db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }

  /** Revokes every session of an agent (e.g. after a password change). */
  async logoutEverywhere(agentId: number) {
    await this.db.delete(sessions).where(eq(sessions.agentId, agentId));
  }

  private async issue(agent: Agent): Promise<Tokens> {
    const user = toUser(agent);
    const refresh = randomBytes(32).toString('base64url');
    await this.db.insert(sessions).values({
      agentId: agent.id,
      tokenHash: hashToken(refresh),
      expiresAt: new Date(Date.now() + REFRESH_TTL_DAYS * 86_400_000),
    });
    const access = await this.jwt.signAsync({ ...user });
    return { access, refresh, user };
  }
}

const baseCookie = (): CookieOptions => ({
  httpOnly: true,
  secure: cookieSecure(),
  sameSite: 'strict',
});

function setSessionCookies(res: Response, tokens: Tokens) {
  res.cookie(ACCESS_COOKIE, tokens.access, {
    ...baseCookie(),
    path: '/',
    maxAge: ACCESS_TTL_SECONDS * 1000,
  });
  res.cookie(REFRESH_COOKIE, tokens.refresh, {
    ...baseCookie(),
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TTL_DAYS * 86_400_000,
  });
}

function clearSessionCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { ...baseCookie(), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...baseCookie(), path: REFRESH_COOKIE_PATH });
}

const refreshCookie = (req: Request) =>
  (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: LOGIN_LIMIT, ttl: 60_000 } })
  @Post('login')
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) body: z.infer<typeof LoginSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.auth.login(body.email, body.password);
    setSessionCookies(res, tokens);
    return { user: tokens.user };
  }

  @Public()
  @Throttle({ default: { limit: LOGIN_LIMIT * 3, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const tokens = await this.auth.refresh(refreshCookie(req));
      setSessionCookies(res, tokens);
      return { user: tokens.user };
    } catch (err) {
      clearSessionCookies(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(refreshCookie(req));
    clearSessionCookies(res);
  }

  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@CurrentAgent() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logoutEverywhere(user.id);
    clearSessionCookies(res);
  }

  @Get('me')
  me(@CurrentAgent() user: AuthUser) {
    return user;
  }
}

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: jwtSecret(),
        signOptions: { expiresIn: ACCESS_TTL_SECONDS },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [JwtModule, AuthService],
})
export class AuthModule {}
