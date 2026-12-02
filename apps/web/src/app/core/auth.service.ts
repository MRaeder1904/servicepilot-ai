import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SystemInfo, User } from './models';

/** Holds the session user and public system info as signals. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  readonly user = signal<User | null>(null);
  readonly systemInfo = signal<SystemInfo | null>(null);
  readonly isAdmin = computed(() => this.user()?.role === 'ADMIN');
  readonly isDemoMode = computed(() => this.systemInfo()?.mode === 'DEMO');

  /** App initializer: CSRF cookie for the login form, system info and current session. */
  async init(): Promise<void> {
    await Promise.allSettled([
      firstValueFrom(this.http.get('/api/auth/csrf')),
      firstValueFrom(this.http.get<SystemInfo>('/api/system/info')).then((info) => this.systemInfo.set(info)),
    ]);
    try {
      this.user.set(await firstValueFrom(this.http.get<User>('/api/auth/me')));
    } catch (err) {
      // 401 = not signed in, the expected answer before login. The interceptor turns the
      // HttpErrorResponse into an ApiError; both carry `status`.
      const status = typeof err === 'object' && err !== null && 'status' in err ? err.status : null;
      if (status !== 401) console.error(err);
      this.user.set(null);
    }
  }

  async login(email: string, password: string): Promise<User> {
    await firstValueFrom(this.http.get('/api/auth/csrf'));
    const user = await firstValueFrom(this.http.post<User>('/api/auth/login', { email, password }));
    this.user.set(user);
    return user;
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/auth/logout', {}));
    } finally {
      this.user.set(null);
      await firstValueFrom(this.http.get('/api/auth/csrf')).catch(() => undefined);
    }
  }

  /** Called by the HTTP interceptor when the server reports an expired/revoked session. */
  sessionExpired(): void {
    this.user.set(null);
  }
}
