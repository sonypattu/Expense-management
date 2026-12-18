import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';
import type { Me } from './models';

const user: Me = {
  id: 'u1',
  name: 'Sneha Iyer',
  email: 'sneha.iyer@acme.example',
  roles: ['employee'],
  department: { id: 'd', name: 'Engineering' },
  manager: { id: 'm', name: 'Rahul Mehta' },
  org: { id: 'o', name: 'Acme', slug: 'acme', isDemo: true },
};
const session = (token: string) => ({ accessToken: token, expiresIn: 900, user });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('AuthService and authInterceptor', () => {
  let auth: AuthService;
  let http: HttpTestingController;
  let client: HttpClient;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
  });

  afterEach(() => http.verify());

  it('signs in and keeps the access token in memory', async () => {
    const p = auth.login('sneha.iyer@acme.example', 'pw');
    http.expectOne('/api/v1/auth/login').flush(session('t1'));
    await p;
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.accessToken()).toBe('t1');
    expect(auth.hasRole('manager')).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it('adds the bearer token to API calls but not to auth endpoints', async () => {
    const p = auth.login('x@y.z', 'pw');
    http.expectOne('/api/v1/auth/login').flush(session('t1'));
    await p;

    void firstValueFrom(client.get('/api/v1/users'));
    expect(http.expectOne('/api/v1/users').request.headers.get('Authorization')).toBe('Bearer t1');

    void auth.refresh();
    expect(http.expectOne('/api/v1/auth/refresh').request.headers.has('Authorization')).toBe(false);
  });

  it('shares one refresh request between concurrent callers', async () => {
    const a = auth.refresh();
    const b = auth.refresh();
    const reqs = http.match('/api/v1/auth/refresh');
    expect(reqs.length).toBe(1);
    reqs[0].flush(session('t2'));
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(auth.accessToken()).toBe('t2');
  });

  it('on 401, refreshes the session once and retries the request', async () => {
    const p = auth.login('x@y.z', 'pw');
    http.expectOne('/api/v1/auth/login').flush(session('old'));
    await p;

    const result = firstValueFrom(client.get<{ ok: boolean }>('/api/v1/departments'));
    http.expectOne('/api/v1/departments').flush({}, { status: 401, statusText: 'Unauthorized' });
    await tick();
    http.expectOne('/api/v1/auth/refresh').flush(session('new'));
    await tick();
    const retry = http.expectOne('/api/v1/departments');
    expect(retry.request.headers.get('Authorization')).toBe('Bearer new');
    retry.flush({ ok: true });
    expect(await result).toEqual({ ok: true });
  });

  it('sends the user to sign in when the session cannot be refreshed', async () => {
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    auth.user.set(user);

    const result = firstValueFrom(client.get('/api/v1/departments')).catch((e) => e.status);
    http.expectOne('/api/v1/departments').flush({}, { status: 401, statusText: 'Unauthorized' });
    await tick();
    http.expectOne('/api/v1/auth/refresh').flush({ error: { code: 'UNAUTHORIZED' } }, { status: 401, statusText: 'Unauthorized' });
    expect(await result).toBe(401);
    expect(auth.isAuthenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login'], expect.anything());
  });

  it('does not try to refresh when sign-in itself fails', async () => {
    const p = auth.login('x@y.z', 'wrong').catch((e) => e.status);
    http.expectOne('/api/v1/auth/login').flush({ error: { message: 'Email or password is incorrect' } }, { status: 401, statusText: 'Unauthorized' });
    expect(await p).toBe(401);
    http.expectNone('/api/v1/auth/refresh');
  });
});
