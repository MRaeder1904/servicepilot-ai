import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { unauthorized } from '../common/errors.js';
import { AuthUser, Role } from './auth.types.js';

export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';

/** Marks a route as accessible without a session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Restricts a route/controller to the given roles (enforced server-side by RolesGuard). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<Request>();
  if (!req.auth) throw unauthorized();
  return req.auth.user;
});
