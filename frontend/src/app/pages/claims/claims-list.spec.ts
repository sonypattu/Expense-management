import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { ClaimsList } from './claims-list';
import type { ClaimSummary } from '../../core/claims.api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const claim = (over: Partial<ClaimSummary>): ClaimSummary => ({
  id: 'c', number: 'EXP-2026-000001', title: 'Claim', status: 'FINANCE_APPROVED', totalPaise: 100000, reimbursablePaise: 100000, itemCount: 1,
  firstExpenseDate: '2026-11-18T06:30:00Z', softViolations: 0, hardViolations: 0, currentApproverName: null, submittedAt: null, createdAt: '2026-11-18T06:30:00Z', ...over,
});

describe('ClaimsList', () => {
  it('counts only own-money amounts as owed, and shows card-only claims as finished', async () => {
    TestBed.configureTestingModule({ imports: [ClaimsList], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ClaimsList);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/api/v1/claims').flush({
      items: [claim({ id: 'a', title: 'Flights', totalPaise: 1_370_100, reimbursablePaise: 0 }), claim({ id: 'b', title: 'Fuel', totalPaise: 397_300, reimbursablePaise: 397_300 })],
      page: 1, pageSize: 20, total: 2,
      byStatus: {
        FINANCE_APPROVED: { count: 3, totalPaise: 2_367_800, reimbursablePaise: 997_700, cardOnly: 1 },
        REIMBURSED: { count: 5, totalPaise: 900_000, reimbursablePaise: 606_000, cardOnly: 0 },
        SUBMITTED: { count: 2, totalPaise: 1_490_300, reimbursablePaise: 1_490_300, cardOnly: 0 },
      },
    });
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const stat = (label: string) => Array.from(el.querySelectorAll('.stat')).find((s) => s.textContent?.includes(label))!.textContent!;
    expect(stat('Approved, to be paid')).toContain('₹9,977');
    expect(stat('Reimbursed so far')).toContain('₹6,060');
    expect(stat('Waiting for approval')).toContain('₹14,903');
    const pills = Array.from(el.querySelectorAll('app-claim-status')).map((p) => p.textContent?.trim());
    expect(pills).toEqual(['Approved, paid by card', 'Approved, to be paid']);
    // Open = 3 approved (1 paid by card, so 2) + 2 submitted
    expect(Array.from(el.querySelectorAll('mat-button-toggle')).find((t) => t.textContent?.includes('Open'))!.textContent).toContain('4');
  });
});
