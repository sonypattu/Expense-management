import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { ApprovalsPage } from './approvals-page';
import { AuthService } from '../../core/auth.service';
import type { InboxClaim } from '../../core/claims.api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const claim = (id: string, over: Partial<InboxClaim> = {}): InboxClaim => ({
  id, number: `EXP-2026-0000${id}`, title: `Claim ${id}`, status: 'SUBMITTED', totalPaise: 100000, reimbursablePaise: 100000, itemCount: 1, firstExpenseDate: null,
  softViolations: 0, hardViolations: 0, currentApproverName: 'Rahul Mehta', submittedAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
  createdAt: '', employee: { id: 'e', name: 'Sneha Iyer' }, departmentName: 'Engineering', level: 'manager', ...over,
});

describe('ApprovalsPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ApprovalsPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).user.set({ id: 'u-rahul', name: 'Rahul Mehta', email: 'r@x', roles: ['employee', 'manager'], department: null, manager: null, org: { id: 'o', name: 'Acme', slug: 'a', isDemo: true } });
  });

  it('lists claims waiting for me with age and policy flags, and bulk-approves the selection', async () => {
    const fixture = TestBed.createComponent(ApprovalsPage);
    fixture.detectChanges();
    http.expectOne('/api/v1/approvals/inbox').flush({ items: [claim('11', { softViolations: 1 }), claim('12')], total: 2 });
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Waiting for me (2)');
    expect(el.textContent).toContain('4 days');
    expect(el.textContent).toContain('1 over limit');

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    (el.querySelector('th input[type=checkbox]') as HTMLInputElement).click(); // select all
    fixture.detectChanges();
    expect(el.textContent).toContain('2 selected · ₹2,000');
    expect(el.textContent).toContain('1 with policy warnings');
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Approve selected'))!.click();
    const req = http.expectOne('/api/v1/approvals/bulk-approve');
    expect(req.request.body.claimIds).toEqual(['11', '12']);
    req.flush({ approved: 2, failed: 0, results: [] });
    await wait();
    http.expectOne('/api/v1/approvals/inbox').flush({ items: [], total: 0 });
    await wait();
    fixture.detectChanges();
    expect(el.textContent).toContain("You're all caught up");
  });
});
