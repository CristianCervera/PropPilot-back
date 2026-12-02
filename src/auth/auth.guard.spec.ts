import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AuthGuard, type AuthUser } from './auth.guard.js';

const jwt = new JwtService({ secret: 'unit-test' });
const user: AuthUser = { id: 7, email: 'a@b.es', name: 'Ana', role: 'agent' };

function context(
  opts: { cookie?: string; isPublic?: boolean; method?: string; csrf?: boolean } = {},
) {
  const request: {
    method: string;
    headers: Record<string, string | undefined>;
    cookies: Record<string, string>;
    user?: AuthUser;
  } = {
    method: opts.method ?? 'GET',
    headers: opts.csrf ? { 'x-requested-with': 'PropPilot' } : {},
    cookies: opts.cookie ? { pp_access: opts.cookie } : {},
  };
  const reflector = { getAllAndOverride: () => opts.isPublic ?? false } as unknown as Reflector;
  const ctx = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new AuthGuard(jwt, reflector), ctx, request };
}

describe('AuthGuard', () => {
  it('lets public routes through without a token', async () => {
    const { guard, ctx } = context({ isPublic: true });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('attaches the user from a valid access cookie', async () => {
    const { guard, ctx, request } = context({ cookie: await jwt.signAsync(user) });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toEqual(user);
  });

  it.each([undefined, '', 'not-a-jwt'])('rejects cookie %s', async (cookie) => {
    const { guard, ctx } = context({ cookie });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects tokens signed with another secret', async () => {
    const forged = await new JwtService({ secret: 'other' }).signAsync(user);
    const { guard, ctx } = context({ cookie: forged });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('requires the CSRF header on state-changing requests', async () => {
    const cookie = await jwt.signAsync(user);
    const blocked = context({ cookie, method: 'POST' });
    await expect(blocked.guard.canActivate(blocked.ctx)).rejects.toBeInstanceOf(ForbiddenException);
    const publicBlocked = context({ method: 'POST', isPublic: true });
    await expect(publicBlocked.guard.canActivate(publicBlocked.ctx)).rejects.toBeInstanceOf(ForbiddenException);
    const allowed = context({ cookie, method: 'DELETE', csrf: true });
    await expect(allowed.guard.canActivate(allowed.ctx)).resolves.toBe(true);
  });
});
