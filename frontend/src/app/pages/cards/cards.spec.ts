import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { MatDialogRef } from '@angular/material/dialog';
import { AuthService } from '../../core/auth.service';
import type { CardSummary, CardTxn, ImportPreview } from '../../core/cards.api';
import { CardsPage } from './cards-page';
import { CardChargesPage } from './card-charges-page';
import { ImportDialog } from './cards-dialogs';

const wait = () => new Promise((r) => setTimeout(r, 0));
const txn = (over: Partial<CardTxn> = {}): CardTxn => ({
  id: 't1', cardLast4: '3186', holder: { id: 'u-sneha', name: 'Sneha Iyer' }, date: '2026-11-20', merchant: 'BLUEJET AIR ONLINE', reference: '51000012',
  amountPaise: 487500, status: 'unmatched', match: null, ignoredReason: null, ageDays: 30, lastRemindedAt: null, importId: 'imp1', ...over,
});
const summary: CardSummary = {
  unmatched: { count: 6, totalPaise: 2_768_300 }, matched: { count: 24, totalPaise: 9_100_000 }, ignored: { count: 1, totalPaise: 410_000 }, overdueCount: 6,
  unassignedCards: [{ cardLast4: '2290', count: 1, totalPaise: 349_900 }],
  holdersWithOpen: [{ id: 'u-sneha', name: 'Sneha Iyer', count: 1, totalPaise: 487_500, oldestDate: '2026-11-20' }],
};

describe('CardsPage', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [CardsPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });

  it('shows what needs a claim, flags overdue charges and unassigned cards', async () => {
    const fixture = TestBed.createComponent(CardsPage);
    fixture.detectChanges();
    http.expectOne('/api/v1/card-transactions/summary').flush(summary);
    await wait();
    http.expectOne((r) => r.url === '/api/v1/card-transactions' && r.params.get('status') === 'unmatched').flush({ items: [txn()], total: 1, page: 1, pageSize: 25 });
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Needs a claim (6)');
    expect(el.textContent).toContain('6 older than 14 days');
    expect(el.textContent).toContain('card ending 2290');
    expect(el.textContent).toContain('BLUEJET AIR ONLINE');
    expect(el.querySelector('.age.overdue')?.textContent).toContain('30 days old');
    expect(el.textContent).toContain('No claim yet');
    http.verify();
  });

  it('remembers who each matched charge belongs to and links to the claim', async () => {
    const fixture = TestBed.createComponent(CardsPage);
    fixture.detectChanges();
    http.expectOne('/api/v1/card-transactions/summary').flush(summary);
    await wait();
    http.expectOne((r) => r.url === '/api/v1/card-transactions').flush({ items: [], total: 0, page: 1, pageSize: 25 });
    await wait();
    (fixture.componentInstance as unknown as { setTab(i: number): void }).setTab(1);
    const matched = txn({ status: 'matched', match: { claimId: 'c9', claimNumber: 'EXP-2026-000090', claimTitle: 'Client visit', claimStatus: 'SUBMITTED', itemId: 'i1', itemMerchant: 'BlueJet', itemDate: '2026-11-20', by: 'auto', byName: null, at: null } });
    http.expectOne((r) => r.url === '/api/v1/card-transactions' && r.params.get('status') === 'matched').flush({ items: [matched], total: 1, page: 1, pageSize: 25 });
    await wait();
    fixture.detectChanges();
    const link = (fixture.nativeElement as HTMLElement).querySelector('a.link') as HTMLAnchorElement;
    expect(link.textContent).toContain('EXP-2026-000090');
    expect(link.getAttribute('href')).toBe('/claims/c9');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('matched automatically');
  });
});

describe('ImportDialog', () => {
  it('previews a statement before importing it, then reports what happened', async () => {
    TestBed.configureTestingModule({
      imports: [ImportDialog],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: MatDialogRef, useValue: { close: () => undefined } }],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ImportDialog);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Choose the statement CSV');

    const input = el.querySelector('input[type=file]') as HTMLInputElement;
    const file = new File(['Txn Date,Card No,Narration,Amount\n'], 'nov.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    const preview: ImportPreview = {
      columns: { date: 'Txn Date', card: 'Card No', merchant: 'Narration', amount: 'Amount' }, statementCard: null, rowCount: 12, newCount: 10, duplicateCount: 1,
      skipped: [{ row: 9, reason: 'Credit, refund or payment' }], errors: [{ row: 12, message: 'no date' }], errorCount: 1, unknownCards: ['6650'], fullCardNumbersSeen: true,
      totalPaise: 5_000_000, firstDate: '2026-11-01', lastDate: '2026-11-28',
      sample: [{ row: 5, date: '2026-11-03', cardLast4: '4021', holderName: 'Rahul Mehta', merchant: 'SKYLINE', amountPaise: 642000 }],
    };
    http.expectOne('/api/v1/card-transactions/import/preview').flush(preview);
    await wait();
    fixture.detectChanges();
    expect(el.textContent).toContain('10new charges');
    expect(el.textContent).toContain('Card ending 6650 is not assigned');
    expect(el.textContent).toContain('Only the last 4 digits are kept');
    expect(el.textContent).toContain('Line 12: no date');

    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Import 10 charges'))!.click();
    http.expectOne('/api/v1/card-transactions/import').flush({
      id: 'i1', fileName: 'nov.csv', uploadedBy: null, rowCount: 12, importedCount: 10, duplicateCount: 1, skippedCount: 1, errorCount: 1, autoMatchedCount: 7,
      totalPaise: 5_000_000, firstDate: '2026-11-01', lastDate: '2026-11-28', createdAt: null, errors: [], unknownCards: ['6650'],
    });
    await wait();
    fixture.detectChanges();
    expect(el.textContent).toContain('7 matched automatically');
    expect(el.textContent).toContain('3 still need a claim');
    http.verify();
  });
});

describe('CardChargesPage', () => {
  it('lists the cardholder’s open charges and starts a claim from one', async () => {
    TestBed.configureTestingModule({ imports: [CardChargesPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    TestBed.inject(AuthService).user.set({ id: 'u-sneha', name: 'Sneha Iyer', email: 's@x', roles: ['employee'], cardLast4s: ['3186'], department: null, manager: null, org: { id: 'o', name: 'Acme', slug: 'a', isDemo: true } });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(CardChargesPage);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/api/v1/card-transactions/mine' && r.params.get('status') === 'unmatched').flush({ items: [txn()], total: 1, page: 1, pageSize: 100 });
    http.expectOne((r) => r.url === '/api/v1/card-transactions/mine' && r.params.get('status') === 'matched').flush({ items: [], total: 0, page: 1, pageSize: 10 });
    await wait();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('(ending 3186)');
    expect(el.textContent).toContain('Need a claim (1 · ₹4,875)');
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Add to a new claim'))!.click();
    expect(navigate).toHaveBeenCalledWith(['/claims/new'], { queryParams: { cardDate: '2026-11-20', cardAmount: 487500, cardMerchant: 'Bluejet Air Online' } });
  });
});
