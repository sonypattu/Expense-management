import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { ReimbursementsPage } from './reimbursements-page';
import { BudgetsPage } from './budgets-page';
import { BarChart } from './bar-chart';
import { presetRange } from './reports-page';
import type { BudgetRow, PayeeGroup } from '../../core/finance.api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const group = (id: string, name: string, claims: [string, number][]): PayeeGroup => ({
  employee: { id, name, email: `${id}@x`, employeeCode: `E${id}`, departmentName: 'Engineering' },
  totalPaise: claims.reduce((s, [, p]) => s + p, 0),
  claims: claims.map(([cid, p]) => ({ id: cid, number: `EXP-2026-${cid}`, title: 'Trip', totalPaise: p })),
});
const budgetRow = (over: Partial<BudgetRow>): BudgetRow => ({
  departmentId: 'd1', departmentName: 'Engineering', departmentCode: 'ENG', headName: 'Rahul Mehta', budgetPaise: 10_000_000,
  spentPaise: 8_500_000, committedPaise: 500_000, remainingPaise: 1_000_000, usedPercent: 90, state: 'warning', ...over,
});

describe('presetRange', () => {
  const at = (iso: string) => new Date(iso);
  it('uses the Indian financial year (April to March) and IST dates', () => {
    expect(presetRange('this-fy', at('2027-02-10T06:00:00Z'))).toEqual({ from: '2026-04-01', to: '2027-02-10' });
    expect(presetRange('this-fy', at('2026-05-03T06:00:00Z'))).toEqual({ from: '2026-04-01', to: '2026-05-03' });
    expect(presetRange('this-quarter', at('2026-12-19T06:00:00Z'))).toEqual({ from: '2026-10-01', to: '2026-12-19' });
    expect(presetRange('this-quarter', at('2027-02-10T06:00:00Z'))).toEqual({ from: '2027-01-01', to: '2027-02-10' });
  });
  it('handles month and year boundaries', () => {
    expect(presetRange('last-month', at('2027-01-05T06:00:00Z'))).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('last-month', at('2028-03-05T06:00:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(presetRange('last-3', at('2027-01-05T06:00:00Z'))).toEqual({ from: '2026-11-01', to: '2027-01-05' });
    // 31 Dec 20:00 UTC is already 1 Jan in India
    expect(presetRange('this-month', at('2026-12-31T20:00:00Z'))).toEqual({ from: '2027-01-01', to: '2027-01-01' });
  });
});

describe('ReimbursementsPage', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ReimbursementsPage], providers: [provideRouter([{ path: '**', children: [] }]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });

  it('groups approved claims by person and creates a batch from the selection', async () => {
    const fixture = TestBed.createComponent(ReimbursementsPage);
    fixture.detectChanges();
    const groups = [group('1', 'Sneha Iyer', [['c1', 150_000], ['c2', 50_000]]), group('2', 'Arjun Rao', [['c3', 99_900]])];
    http.expectOne('/api/v1/reimbursements/ready').flush({ groups, totalPaise: 299_900, claimCount: 3 });
    http.expectOne('/api/v1/reimbursements').flush({ items: [] });
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Ready to pay (3)');
    expect(el.textContent).toContain('Sneha Iyer');

    (el.querySelectorAll('td input[type=checkbox]')[0] as HTMLInputElement).click();
    fixture.detectChanges();
    expect(el.textContent).toContain('2 claims for 1 person · ₹2,000');
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Create payout batch'))!.click();
    const req = http.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/reimbursements');
    expect(req.request.body.claimIds).toEqual(['c1', 'c2']);
    req.flush({ id: 'b1', number: 'PAY-2026-0001', totalPaise: 200_000, skipped: 0 });
    await wait();
    http.verify();
  });
});

describe('BudgetsPage', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [BudgetsPage], providers: [provideRouter([{ path: '**', children: [] }]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });

  it('opens the month from the alert link, shows state with text, and saves an inline edit', async () => {
    const fixture = TestBed.createComponent(BudgetsPage);
    fixture.componentRef.setInput('month', '2026-11');
    fixture.detectChanges();
    const rows = [budgetRow({}), budgetRow({ departmentId: 'd2', departmentName: 'Sales', budgetPaise: null, remainingPaise: null, usedPercent: null, state: 'none' })];
    http.expectOne((r) => r.url === '/api/v1/budgets/summary' && r.params.get('month') === '2026-11')
      .flush({ month: '2026-11', departments: rows, totals: { budgetPaise: 10_000_000, spentPaise: 8_500_000, committedPaise: 500_000 }, canEdit: true });
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('November 2026');
    expect(el.textContent).toContain('80% or more used');
    expect(el.textContent).toContain('No budget');
    expect(el.textContent).toContain('Copy October budgets');

    (el.querySelector('button[aria-label="Edit Sales budget"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const input = el.querySelector('input[type=number]') as HTMLInputElement;
    input.value = '50000';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const req = http.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/budgets');
    expect(req.request.body).toEqual({ departmentId: 'd2', month: '2026-11', amountPaise: 5_000_000 });
    req.flush({ month: '2026-11', departments: rows, totals: { budgetPaise: 15_000_000, spentPaise: 8_500_000, committedPaise: 500_000 } });
    await wait();
    http.verify();
  });
});

describe('BarChart', () => {
  it('draws one bar per value, gives each an accessible label and offers a table view', () => {
    TestBed.configureTestingModule({ imports: [BarChart] });
    const fixture = TestBed.createComponent(BarChart);
    fixture.componentRef.setInput('title', 'By category');
    fixture.componentRef.setInput('data', [
      { key: 'a', label: 'Travel', value: 4_000_000, detail: '12 bills · 5 claims' },
      { key: 'b', label: 'Meals', value: 1_000_000 },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const items = el.querySelectorAll('li');
    expect(items.length).toBe(2);
    expect(items[0].getAttribute('aria-label')).toBe('Travel: ₹40,000, 12 bills · 5 claims');
    expect((el.querySelectorAll('.hbar')[1] as HTMLElement).style.width).toBe('25%');

    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Table'))!.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('draws vertical bars with a square base and rounded top', () => {
    TestBed.configureTestingModule({ imports: [BarChart] });
    const fixture = TestBed.createComponent(BarChart);
    fixture.componentRef.setInput('title', 'By month');
    fixture.componentRef.setInput('orientation', 'vertical');
    fixture.componentRef.setInput('data', [{ key: '2026-10', label: 'Oct', value: 500_000 }, { key: '2026-11', label: 'Nov', value: 900_000 }]);
    fixture.detectChanges();
    const paths = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('path.bar')).map((p) => p.getAttribute('d')!);
    expect(paths.length).toBe(2);
    expect(paths[0]).toMatch(/^M[\d.]+,216V.*Q.*Z$/);
  });
});
