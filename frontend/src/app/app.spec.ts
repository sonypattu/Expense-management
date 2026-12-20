import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { App } from './app';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { AuthService } from './core/auth.service';
import type { Me } from './core/models';

const ANITA: Me = {
  id: 'u1',
  name: 'Anita Rao',
  email: 'anita.rao@acme.example',
  roles: ['employee', 'finance', 'admin'],
  department: { id: 'd1', name: 'Finance' },
  manager: null,
  org: { id: 'o1', name: 'Acme Technologies (Demo)', slug: 'acme-demo', isDemo: true },
};

describe('App', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  it('sends signed-out visitors to sign in, remembering where they were going', async () => {
    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/approvals');
    await fixture.whenStable();
    http.expectOne('/api/v1/auth/demo-accounts').flush({ password: 'Demo@12345', accounts: [] });
    await fixture.whenStable();

    expect(router.url).toBe('/login?returnUrl=%2Fapprovals');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Sign in');
  });

  it('shows the shell, the menu for the user’s roles and their name when signed in', async () => {
    TestBed.inject(AuthService).user.set(ANITA);
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/');
    await fixture.whenStable();
    http.expectOne('/api/v1/health').flush({ status: 'ok', db: 'ok' });
    http.expectOne('/api/v1/notifications').flush({ unread: 2, items: [] });
    http.match('/api/v1/approvals/inbox').forEach((r) => r.flush({ items: [], total: 3 }));
    http.match((r) => r.url === '/api/v1/claims').forEach((r) => r.flush({ items: [], page: 1, pageSize: 1, total: 0, byStatus: {} }));
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.brand')?.textContent).toContain('Expense Manager');
    expect(el.querySelectorAll('a[mat-list-item]').length).toBe(8); // finance + admin see everything except a cardholder's own charges
    expect(el.querySelector('h1')?.textContent).toContain('Anita');
    expect(el.textContent).toContain('Acme Technologies (Demo)');
    expect(el.textContent).toContain('API: ok');
    expect(el.querySelector('.bell')?.getAttribute('aria-label')).toBe('Notifications, 2 unread');
    expect(el.querySelector('.count-pill')?.textContent).toContain('3 waiting'); // approvals count, read out as "3 waiting"
  });
});
