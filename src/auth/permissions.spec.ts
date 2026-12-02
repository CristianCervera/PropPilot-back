import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from './auth.guard.js';
import { assertCanManage, canManage } from './permissions.js';

const admin: AuthUser = { id: 1, email: 'a@x.es', name: 'A', role: 'admin' };
const agent: AuthUser = { id: 2, email: 'b@x.es', name: 'B', role: 'agent' };

describe('canManage', () => {
  it('lets admins manage any record', () => {
    expect(canManage(admin, 99)).toBe(true);
    expect(canManage(admin, null)).toBe(true);
  });

  it('lets agents manage only their own records', () => {
    expect(canManage(agent, 2)).toBe(true);
    expect(canManage(agent, 3)).toBe(false);
    expect(canManage(agent, null)).toBe(false);
    expect(() => assertCanManage(agent, 3)).toThrow(ForbiddenException);
  });
});
