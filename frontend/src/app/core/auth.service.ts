import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { Me, Role, SessionResponse } from './models';

export interface DemoAccounts {
  password: string;
  accounts: { email: string; name: string; roles: Role[] }[];
}

/**
 * Holds the signed-in session.
 * The access token lives only in memory (never localStorage); the refresh token is an
 * httpOnly cookie the browser sends to /api/v1/auth, so a page reload restores the session.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly token = signal<string | null>(null);
  readonly user = signal<Me | null>(null);
  readonly isAuthenticated = computed(() => this.user() !== null);
  private refreshing: Promise<boolean> | null = null;

  accessToken(): string | null {
    return this.token();
  }

  hasRole(...roles: Role[]): boolean {
    return !!this.user()?.roles.some((r) => roles.includes(r));
  }

  async login(email: string, password: string): Promise<Me> {
    return this.apply(await firstValueFrom(this.http.post<SessionResponse>('/api/v1/auth/login', { email, password })));
  }

  async signup(input: { companyName: string; name: string; email: string; password: string }): Promise<Me> {
    return this.apply(await firstValueFrom(this.http.post<SessionResponse>('/api/v1/auth/signup-org', input)));
  }

  async acceptInvite(token: string, password: string, name?: string): Promise<Me> {
    return this.apply(await firstValueFrom(this.http.post<SessionResponse>('/api/v1/auth/accept-invite', { token, password, name })));
  }

  invitePreview(token: string) {
    return firstValueFrom(this.http.get<{ name: string; email: string; orgName: string }>(`/api/v1/auth/invite/${encodeURIComponent(token)}`));
  }

  demoAccounts(): Promise<DemoAccounts> {
    return firstValueFrom(this.http.get<DemoAccounts>('/api/v1/auth/demo-accounts'));
  }

  /** Gets a new access token using the refresh cookie. Concurrent callers share one request. */
  refresh(): Promise<boolean> {
    this.refreshing ??= firstValueFrom(this.http.post<SessionResponse>('/api/v1/auth/refresh', {}))
      .then((s) => {
        this.apply(s);
        return true;
      })
      .catch(() => {
        this.clear();
        return false;
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /** Called once at start-up: silently restores the session if the refresh cookie is valid. */
  async restoreSession(): Promise<void> {
    await this.refresh();
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/v1/auth/logout', {}));
    } catch {
      /* signing out locally is enough */
    }
    this.clear();
    await this.router.navigateByUrl('/login');
  }

  /** Session ended by the server (e.g. refresh failed): go to sign-in, remembering where we were. */
  async sessionExpired(): Promise<void> {
    this.clear();
    const returnUrl = this.router.url.startsWith('/login') ? undefined : this.router.url;
    await this.router.navigate(['/login'], { queryParams: returnUrl ? { returnUrl } : {} });
  }

  private apply(s: SessionResponse): Me {
    this.token.set(s.accessToken);
    this.user.set(s.user);
    return s.user;
  }

  private clear() {
    this.token.set(null);
    this.user.set(null);
  }
}
