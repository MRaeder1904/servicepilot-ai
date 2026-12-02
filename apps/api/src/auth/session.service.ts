import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { sessions, users } from '../database/schema.js';
import { AuthContext } from './auth.types.js';
import { newToken, sha256 } from './tokens.js';

export interface IssuedSession {
  token: string;
  csrfToken: string;
  expiresAt: Date;
}

/**
 * Server-side, revocable sessions. Only SHA-256 hashes of the session and CSRF
 * tokens are stored, so a database leak exposes no usable cookies.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
  ) {}

  async create(userId: string): Promise<IssuedSession> {
    const token = newToken();
    const csrfToken = newToken();
    const expiresAt = new Date(Date.now() + this.config.env.SESSION_TTL_HOURS * 3600_000);
    await this.db.insert(sessions).values({
      tokenHash: sha256(token),
      csrfTokenHash: sha256(csrfToken),
      userId,
      expiresAt,
    });
    // Opportunistic housekeeping of sessions that expired more than a week ago.
    await this.db.delete(sessions).where(lt(sessions.expiresAt, sql`now() - interval '7 days'`));
    return { token, csrfToken, expiresAt };
  }

  async resolve(token: string): Promise<AuthContext | null> {
    const [row] = await this.db
      .select({
        sessionId: sessions.id,
        csrfTokenHash: sessions.csrfTokenHash,
        lastSeenAt: sessions.lastSeenAt,
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenHash, sha256(token)),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, sql`now()`),
          eq(users.active, true),
        ),
      )
      .limit(1);
    if (!row) return null;

    if (Date.now() - row.lastSeenAt.getTime() > 5 * 60_000) {
      await this.db
        .update(sessions)
        .set({ lastSeenAt: new Date() })
        .where(eq(sessions.id, row.sessionId));
    }
    return {
      sessionId: row.sessionId,
      csrfTokenHash: row.csrfTokenHash,
      user: { id: row.id, email: row.email, displayName: row.displayName, role: row.role },
    };
  }

  async revoke(sessionId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }
}
