import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { ClaimPage } from './claim-page';
import { AuthService } from '../../core/auth.service';
import type { Category, ClaimDetail } from '../../core/claims.api';

const MEALS: Category = {
  id: 'cat-meals', name: 'Meals', code: 'MEALS', icon: 'restaurant', glCode: null, active: true,
  policy: { maxPerItemPaise: 150000, maxPerDayPaise: 200000, maxPerMonthPaise: null, receiptRequiredAbovePaise: 50000, blocked: false, maxAgeDays: 60, requiresProject: false },
};
const me = { id: 'u-sneha', name: 'Sneha Iyer', email: 's@x', roles: ['employee' as const], department: null, manager: null, org: { id: 'o', name: 'Acme', slug: 'a', isDemo: true } };
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function detail(over: Partial<ClaimDetail> = {}): ClaimDetail {
  return {
    id: 'c1', number: 'EXP-2026-000081', title: 'Team lunch', purpose: '', projectCode: '', status: 'DRAFT', currentLevel: null, myActions: [], totalPaise: 180000, reimbursablePaise: 180000, cardPaise: 0,
    employee: { id: 'u-sneha', name: 'Sneha Iyer' }, currentApprover: null, submittedAt: null, reimbursedAt: null,
    createdAt: '2026-12-18T06:00:00Z', updatedAt: '2026-12-18T06:00:00Z',
    items: [{ id: 'i1', categoryId: 'cat-meals', categoryName: 'Meals', categoryIcon: 'restaurant', merchant: 'Green Leaf Cafe', description: '', expenseDate: '2026-12-18T06:30:00Z', amountPaise: 180000, taxPaise: null, gstin: '', paymentMode: 'personal', card: null, receipts: [], violations: [{ rule: 'MAX_PER_ITEM', severity: 'soft', message: '₹1,800 is over the ₹1,500 limit per bill for Meals' }], justification: '' }],
    approvals: [], events: [{ type: 'created', fromStatus: null, toStatus: 'DRAFT', comment: '', at: '2026-12-18T06:00:00Z', actor: { id: 'u-sneha', name: 'Sneha Iyer' } }],
    ...over,
  };
}

describe('ClaimPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ClaimPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).user.set(me);
  });

  it('starts a new claim with one empty bill dated today and checks policy live', async () => {
    const fixture = TestBed.createComponent(ClaimPage);
    fixture.detectChanges();
    http.expectOne('/api/v1/categories').flush({ items: [MEALS] });
    await wait();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('New claim');
    expect(el.textContent).toContain('Bill 1');
    const date = el.querySelector<HTMLInputElement>('input[type=date]')!;
    expect(date.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // fill in an amount over the per-bill limit
    const page = fixture.componentInstance as unknown as { items: { at(i: number): { patchValue(v: object): void } } };
    page.items.at(0).patchValue({ categoryId: 'cat-meals', amount: 1800, merchant: 'Green Leaf Cafe' });
    await wait(450);
    const check = http.expectOne('/api/v1/claims/policy-check');
    expect(check.request.body.items[0]).toEqual(expect.objectContaining({ categoryId: 'cat-meals', amountPaise: 180000, receiptCount: 0 }));
    check.flush({ items: [[{ rule: 'RECEIPT_REQUIRED', severity: 'hard', message: 'A receipt is required for Meals above ₹500' }, { rule: 'MAX_PER_ITEM', severity: 'soft', message: '₹1,800 is over the ₹1,500 limit per bill for Meals' }]] });
    await wait();
    fixture.detectChanges();

    expect(el.textContent).toContain('A receipt is required for Meals above ₹500');
    expect(el.textContent).toContain('1 problem(s) to fix');
    expect(el.textContent).toContain('Why should this be reimbursed?'); // justification box for the soft violation
    const submit = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Submit for approval'))!;
    expect(submit.disabled).toBe(true);
    expect(el.querySelector('.total-value')?.textContent).toContain('₹1,800');
  });

  it('saves a new draft as whole paise and moves to its own URL', async () => {
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ClaimPage);
    fixture.detectChanges();
    http.expectOne('/api/v1/categories').flush({ items: [MEALS] });
    await wait();

    const page = fixture.componentInstance as unknown as {
      form: { patchValue(v: object): void };
      items: { at(i: number): { patchValue(v: object): void } };
      saveDraft(): Promise<void>;
    };
    page.form.patchValue({ title: 'Team lunch' });
    page.items.at(0).patchValue({ categoryId: 'cat-meals', amount: 1499.5, merchant: 'Green Leaf Cafe', expenseDate: '2026-12-18' });
    const saving = page.saveDraft();
    const req = http.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/claims');
    expect(req.request.body.items[0]).toEqual(expect.objectContaining({ amountPaise: 149950, expenseDate: '2026-12-18', receiptIds: [] }));
    req.flush(detail({ totalPaise: 149950 }));
    await saving;
    expect(navigate).toHaveBeenCalledWith(['/claims', 'c1'], { replaceUrl: true });
    http.match('/api/v1/claims/policy-check').forEach((r) => r.flush({ items: [[]] }));
  });

  it('shows submitted claims read-only with their history', async () => {
    const fixture = TestBed.createComponent(ClaimPage);
    fixture.componentRef.setInput('id', 'c1');
    fixture.detectChanges();
    http.expectOne('/api/v1/categories').flush({ items: [MEALS] });
    http.expectOne('/api/v1/claims/c1').flush(
      detail({
        status: 'SUBMITTED',
        currentApprover: { id: 'u-rahul', name: 'Rahul Mehta' },
        items: [{ ...detail().items[0], justification: 'Client meeting ran late' }],
        events: [...detail().events, { type: 'submitted', fromStatus: 'DRAFT', toStatus: 'SUBMITTED', comment: '', at: '2026-12-18T07:00:00Z', actor: { id: 'u-sneha', name: 'Sneha Iyer' } }],
      }),
    );
    await wait();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('form')).toBeNull();
    expect(el.textContent).toContain('Awaiting manager');
    expect(el.textContent).toContain('with Rahul Mehta');
    expect(el.textContent).toContain('Justification: Client meeting ran late');
    expect(el.textContent).toContain('Submitted for approval');
    expect(el.textContent).toContain('Withdraw claim');
  });
});

describe('ClaimPage as an approver', () => {
  let http: HttpTestingController;
  const rahul = { ...me, id: 'u-rahul', name: 'Rahul Mehta', roles: ['employee' as const, 'manager' as const] };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ClaimPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).user.set(rahul);
  });

  async function openPending() {
    const fixture = TestBed.createComponent(ClaimPage);
    fixture.componentRef.setInput('id', 'c1');
    fixture.detectChanges();
    http.expectOne('/api/v1/categories').flush({ items: [MEALS] });
    http.expectOne('/api/v1/claims/c1').flush(
      detail({ status: 'SUBMITTED', currentLevel: 'manager', myActions: ['approve', 'return', 'reject'], submittedAt: '2026-12-18T07:00:00Z', currentApprover: { id: 'u-rahul', name: 'Rahul Mehta' } }),
    );
    await wait();
    fixture.detectChanges();
    return fixture;
  }

  it('shows the decision panel with a warning for bills over policy', async () => {
    const el = (await openPending()).nativeElement as HTMLElement;
    expect(el.textContent).toContain('Your decision');
    expect(el.textContent).toContain('Manager approval');
    expect(el.textContent).toContain('1 bill(s) over policy limits');
    expect(el.textContent).not.toContain('Withdraw claim'); // only the employee can withdraw
  });

  it('requires a comment to return a claim', async () => {
    const fixture = await openPending();
    const el = fixture.nativeElement as HTMLElement;
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Return for changes'))!.click();
    await wait();
    fixture.detectChanges();
    expect(el.textContent).toContain('Say what the employee needs to change.');
    http.expectNone('/api/v1/claims/c1/return');
  });

  it('approves with an optional comment and goes back to the inbox', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = await openPending();
    const el = fixture.nativeElement as HTMLElement;
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Approve'))!.click();
    const req = http.expectOne('/api/v1/claims/c1/approve');
    expect(req.request.body).toEqual({ comment: '' });
    req.flush(detail({ status: 'MANAGER_APPROVED', currentLevel: 'finance' }));
    await wait();
    expect(navigate).toHaveBeenCalledWith('/approvals');
  });

  it('lets a cardholder start a claim from a card charge as a company card bill, and sends the payment mode', async () => {
    TestBed.inject(AuthService).user.set({ ...me, cardLast4s: ['3186'] });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ClaimPage);
    fixture.componentRef.setInput('cardDate', '2026-12-12');
    fixture.componentRef.setInput('cardAmount', '642050');
    fixture.componentRef.setInput('cardMerchant', 'Skyline Airways Mumbai');
    fixture.detectChanges();
    http.expectOne('/api/v1/categories').flush({ items: [MEALS] });
    await wait();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Paid with');
    expect(el.querySelector<HTMLInputElement>('input[type=date]')!.value).toBe('2026-12-12');
    expect(el.querySelector('.total-split')?.textContent).toContain('₹0 to reimburse · ₹6,420.50 on company card');
    expect(el.textContent).toContain('not paid back to you');

    const page = fixture.componentInstance as unknown as { items: { at(i: number): { patchValue(v: object): void } }; saveDraft(): Promise<void> };
    page.items.at(0).patchValue({ categoryId: 'cat-meals' });
    const saving = page.saveDraft();
    const req = http.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/claims');
    expect(req.request.body.title).toBe('Skyline Airways Mumbai');
    expect(req.request.body.items[0]).toEqual(expect.objectContaining({ amountPaise: 642050, merchant: 'Skyline Airways Mumbai', paymentMode: 'corporate_card' }));
    req.flush(detail());
    await saving;
    http.match('/api/v1/claims/policy-check').forEach((r) => r.flush({ items: [[]] }));
  });

  it('hides the payment choice from people without a company card', async () => {
    const fixture = TestBed.createComponent(ClaimPage);
    fixture.detectChanges();
    http.expectOne('/api/v1/categories').flush({ items: [MEALS] });
    await wait();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Paid with');
  });

  it('shows whether a card bill is matched to the statement', async () => {
    const fixture = TestBed.createComponent(ClaimPage);
    fixture.componentRef.setInput('id', 'c1');
    fixture.detectChanges();
    http.expectOne('/api/v1/categories').flush({ items: [MEALS] });
    const card = { transactionId: 't1', cardLast4: '3186', date: '2026-12-12', amountPaise: 180000, merchant: 'GREEN LEAF', by: 'auto' as const };
    http.expectOne('/api/v1/claims/c1').flush(
      detail({ status: 'SUBMITTED', reimbursablePaise: 0, cardPaise: 180000, items: [{ ...detail().items[0], paymentMode: 'corporate_card', card }] }),
    );
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.card-chip.linked')?.textContent).toContain('Company card ending 3186 · matched to the statement charge on 12 Dec 2026');
    expect(el.querySelector('.total-split')?.textContent).toContain('₹0 to reimburse');
  });
});
