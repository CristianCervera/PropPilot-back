import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AuthGuard, type AuthUser } from './auth.guard.js';

const jwt = new JwtService({ secret: 'unit-test' });
const user: AuthUser = { id: 7, email: 'a@b.es', name: 'Ana', role: 'agent' };

function context(authorization?: string, isPublic = false) {
  const request: { headers: Record<string, string | undefined>; user?: AuthUser } = {
    headers: { authorization },
  };
  const reflector = { getAllAndOverride: () => isPublic } as unknown as Reflector;
  const ctx = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new AuthGuard(jwt, reflector), ctx, request };
}

describe('AuthGuard', () => {
  it('lets public routes through without a token', async () => {
    const { guard, ctx } = context(undefined, true);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('attaches the user from a valid bearer token', async () => {
    const { guard, ctx, request } = context(`Bearer ${await jwt.signAsync(user)}`);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toMatchObject(user);
  });

  it.each([undefined, 'Basic abc', 'Bearer', 'Bearer not-a-jwt'])('rejects %s', async (header) => {
    const { guard, ctx } = context(header);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects tokens signed with another secret', async () => {
    const forged = await new JwtService({ secret: 'other' }).signAsync(user);
    const { guard, ctx } = context(`Bearer ${forged}`);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
