import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { ACCESS_COOKIE, CSRF_HEADER } from './config.js';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'agent';
}

const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const CurrentAgent = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest<Request & { user: AuthUser }>().user,
);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cookie-authenticated requests that change state must carry the SPA's custom
 * header. Browsers never add custom headers to cross-site form posts, and
 * cross-origin fetches need a CORS preflight that only allowed origins pass.
 */
export function assertCsrfHeader(request: Request) {
  if (!SAFE_METHODS.has(request.method) && !request.headers[CSRF_HEADER]) {
    throw new ForbiddenException('Missing X-Requested-With header');
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthUser }>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    // Public endpoints that act on cookies (refresh, logout) need the header too.
    assertCsrfHeader(request);
    if (isPublic) return true;

    const token = (request.cookies as Record<string, string> | undefined)?.[ACCESS_COOKIE];
    if (!token) throw new UnauthorizedException();

    try {
      const { id, email, name, role } = await this.jwt.verifyAsync<AuthUser>(token);
      request.user = { id, email, name, role };
    } catch {
      throw new UnauthorizedException();
    }
    return true;
  }
}
