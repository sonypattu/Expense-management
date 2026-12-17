import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of } from 'rxjs';

export type ApiStatus = 'ok' | 'degraded' | 'offline';

interface HealthResponse {
  status: 'ok' | 'degraded';
  db: 'ok' | 'down';
}

/** Calls GET /api/v1/health. The API is always reached at the relative path /api,
 *  proxied to the backend by `ng serve` locally and by nginx in production. */
@Injectable({ providedIn: 'root' })
export class HealthService {
  private readonly http = inject(HttpClient);

  status(): Observable<ApiStatus> {
    return this.http.get<HealthResponse>('/api/v1/health').pipe(
      map((r) => r.status),
      catchError((err) => of<ApiStatus>(err?.status === 503 ? 'degraded' : 'offline')),
    );
  }
}
