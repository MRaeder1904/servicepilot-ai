import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { eq } from 'drizzle-orm';
import type { CookieOptions, Request, Response } from 'express';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { unauthorized } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { users } from '../database/schema.js';
import { CurrentUser, Public } from './auth.decorators.js';
import { type AuthUser, CSRF_COOKIE, SESSION_COOKIE } from './auth.types.js';
import { dummyPasswordHash, verifyPassword } from './password.js';
import { SessionService } from './session.service.js';
import { newToken } from './tokens.js';

const loginSchema = z.object({
  email: z.email({ message: 'Bitte eine gültige E-Mail-Adresse angeben.' }).max(254),
  password: z.string().min(1, 'Bitte ein Passwort angeben.').max(200),
});

@ApiTags('Authentifizierung')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sessions: SessionService,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  private cookieOptions(httpOnly: boolean, expires?: Date): CookieOptions {
    return {
      httpOnly,
      secure: this.config.env.COOKIE_SECURE,
      sameSite: httpOnly ? 'lax' : 'strict',
      path: '/',
      ...(expires ? { expires } : {}),
    };
  }

  @Public()
  @Get('csrf')
  @ApiOperation({ summary: 'Setzt ein CSRF-Cookie für die Anmeldung (Double-Submit).' })
  csrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const existing = (req.cookies as Record<string, string> | undefined)?.[CSRF_COOKIE];
    if (!existing) res.cookie(CSRF_COOKIE, newToken(), this.cookieOptions(false));
    return { ok: true };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Anmeldung mit E-Mail und Passwort; setzt HttpOnly-Session-Cookie.' })
  async login(
    @Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUser> {
    const email = body.email.trim().toLowerCase();
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    // Always run a hash verification so response time does not reveal whether the e-mail exists.
    const valid = await verifyPassword(body.password, user?.passwordHash ?? (await dummyPasswordHash()));
    if (!user || !user.active || !valid) {
      throw unauthorized('INVALID_CREDENTIALS', 'E-Mail-Adresse oder Passwort ist falsch.');
    }

    const issued = await this.sessions.create(user.id);
    await this.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    await this.audit.record({
      actorId: user.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
    });

    res.cookie(SESSION_COOKIE, issued.token, this.cookieOptions(true, issued.expiresAt));
    res.cookie(CSRF_COOKIE, issued.csrfToken, this.cookieOptions(false, issued.expiresAt));
    return { id: user.id, email: user.email, displayName: user.displayName, role: user.role };
  }

  @Post('logout')
  @HttpCode(200)
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Widerruft die aktuelle Sitzung serverseitig.' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (req.auth) {
      await this.sessions.revoke(req.auth.sessionId);
      await this.audit.record({
        actorId: req.auth.user.id,
        action: 'auth.logout',
        entityType: 'user',
        entityId: req.auth.user.id,
      });
    }
    res.clearCookie(SESSION_COOKIE, this.cookieOptions(true));
    res.clearCookie(CSRF_COOKIE, this.cookieOptions(false));
    return { ok: true };
  }

  @Get('me')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Aktuell angemeldeter Benutzer.' })
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }
}
