import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppError, forbidden, unauthorized } from '../common/errors.js';
import { IS_PUBLIC, ROLES } from './auth.decorators.js';
import { CSRF_COOKIE, CSRF_HEADER, Role, SESSION_COOKIE } from './auth.types.js';
import { SessionService } from './session.service.js';
import { safeEqual, sha256 } from './tokens.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** 1) Resolves the session cookie. Every route requires a session unless marked @Public(). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    if (token) {
      const auth = await this.sessions.resolve(token);
      if (auth) req.auth = auth;
    }
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!isPublic && !req.auth) throw unauthorized();
    return true;
  }
}

/**
 * 2) CSRF protection for state-changing requests:
 *    - double submit: X-CSRF-Token header must equal the sp_csrf cookie, and
 *    - for authenticated requests the token must also match the hash bound to the session.
 *    Session cookies are additionally SameSite=Lax and HttpOnly.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;

    const header = req.header(CSRF_HEADER);
    const cookie = (req.cookies as Record<string, string> | undefined)?.[CSRF_COOKIE];
    const csrfError = new AppError(
      403,
      'CSRF_INVALID',
      'Sicherheitsprüfung fehlgeschlagen. Bitte laden Sie die Seite neu.',
    );
    if (!header || !cookie || !safeEqual(header, cookie)) throw csrfError;
    if (req.auth && !safeEqual(sha256(header), req.auth.csrfTokenHash)) throw csrfError;
    return true;
  }
}

/** 3) Role check – the authoritative permission check (frontend guards are only convenience). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.auth) throw unauthorized();
    if (!roles.includes(req.auth.user.role)) throw forbidden();
    return true;
  }
}
