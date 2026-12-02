import { ForbiddenException } from '@nestjs/common';
import { tr } from '../common/i18n.js';
import type { AuthUser } from './auth.guard.js';

/** Admins manage everything; agents only the records assigned to them. */
export const canManage = (user: AuthUser, ownerAgentId: number | null | undefined) =>
  user.role === 'admin' || (ownerAgentId != null && ownerAgentId === user.id);

export function assertCanManage(user: AuthUser, ownerAgentId: number | null | undefined) {
  if (!canManage(user, ownerAgentId)) {
    throw new ForbiddenException(
      tr(
        'Solo el agente asignado o un administrador puede hacer esto.',
        'Only the assigned agent or an admin can do this.',
      ),
    );
  }
}
