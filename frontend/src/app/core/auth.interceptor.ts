import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

const isAuthEndpoint = (url: string) => url.includes('/api/v1/auth/');

/**
 * Adds the access token to API calls. When a call fails with 401 (token expired),
 * refreshes the session once and retries; if that fails, sends the user to sign in.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const withToken = (r: HttpRequest<unknown>) => {
    const token = auth.accessToken();
    return token && r.url.startsWith('/api/') && !isAuthEndpoint(r.url)
      ? r.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
      : r;
  };

  return next(withToken(req)).pipe(
    catchError((err: unknown) => {
      const expired = err instanceof HttpErrorResponse && err.status === 401 && !isAuthEndpoint(req.url) && req.url.startsWith('/api/');
      if (!expired) return throwError(() => err);
      return from(auth.refresh()).pipe(
        switchMap((ok) => {
          if (ok) return next(withToken(req));
          void auth.sessionExpired();
          return throwError(() => err);
        }),
      );
    }),
  );
};
