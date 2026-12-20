import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { AuthService } from '../../core/auth.service';
import { CardsApi, shortDate, type CardTxn } from '../../core/cards.api';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';

/** The signed-in cardholder's company card charges: which still need a claim, and which are covered. */
@Component({
  selector: 'app-card-charges-page',
  imports: [RouterLink, MatButtonModule, MatIconModule, MatCardModule, MatProgressBarModule],
  template: `
    <h1>My card charges</h1>
    <p class="sub">
      Charges on your company card@if (cards().length) { (ending {{ cards().join(', ') }}) } from the statements finance has imported.
      Add each one to an expense claim with its receipt and choose <strong>Company card</strong> as the payment. It is matched when you submit the claim.
      Company card bills are already paid, so they are never paid back to you.
    </p>

    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

    @if (!loading() && !cards().length && !open().length && !matched().length) {
      <mat-card appearance="outlined" class="empty"><mat-icon aria-hidden="true">credit_card_off</mat-icon><p>You don't have a company card. If you do, ask finance or an admin to add its last 4 digits to your profile.</p></mat-card>
    } @else if (!loading()) {
      <h2>Need a claim <span class="muted">({{ openLabel() }})</span></h2>
      @if (!open().length) {
        <p class="all-done"><mat-icon aria-hidden="true">task_alt</mat-icon> Every charge on your card has a claim.</p>
      }
      <ul class="list">
        @for (t of open(); track t.id) {
          <li>
            <mat-icon class="icon" aria-hidden="true">credit_card</mat-icon>
            <div class="main">
              <div class="strong">{{ t.merchant }}</div>
              <div class="muted small">{{ date(t.date) }} · card ending {{ t.cardLast4 }} · <span [class.overdue]="t.ageDays > 14">{{ t.ageDays }} {{ t.ageDays === 1 ? 'day' : 'days' }} ago</span></div>
            </div>
            <div class="amount">{{ money(t.amountPaise) }}</div>
            <button mat-flat-button (click)="claim(t)"><mat-icon>add</mat-icon> Add to a new claim</button>
          </li>
        }
      </ul>
      @if (open().length) {
        <p class="muted small">Already added it to a claim? Make sure the bill says <strong>Company card</strong>, has the same amount and date, and that the claim is submitted. Drafts are not matched.</p>
      }

      @if (matched().length) {
        <h2>Matched to your claims</h2>
        <ul class="list">
          @for (t of matched(); track t.id) {
            <li>
              <mat-icon class="icon ok" aria-hidden="true">check_circle</mat-icon>
              <div class="main">
                <div class="strong">{{ t.merchant }}</div>
                <div class="muted small">{{ date(t.date) }} · on <a [routerLink]="['/claims', t.match!.claimId]">{{ t.match!.claimNumber }} {{ t.match!.claimTitle }}</a></div>
              </div>
              <div class="amount">{{ money(t.amountPaise) }}</div>
            </li>
          }
        </ul>
      }
    }
  `,
  styles: `
    :host { display: block; max-width: 900px; }
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    h2 { font: var(--mat-sys-title-medium); margin: 24px 0 8px; }
    .sub { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); margin: 4px 0 8px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .small { font: var(--mat-sys-body-small); }
    .strong { font-weight: 500; }
    .list { list-style: none; padding: 0; margin: 0; border: 1px solid var(--mat-sys-outline-variant); border-radius: 12px; }
    .list li { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--mat-sys-outline-variant); flex-wrap: wrap; }
    .list li:last-child { border-bottom: none; }
    .main { flex: 1; min-width: 180px; }
    .icon { color: var(--mat-sys-on-surface-variant); }
    .icon.ok { color: #1b6b3a; }
    .amount { font: var(--mat-sys-title-small); white-space: nowrap; }
    .overdue { color: #8a5300; font-weight: 500; }
    .all-done { display: flex; gap: 8px; align-items: center; color: #1b6b3a; }
    .empty { padding: 24px; display: flex; gap: 12px; align-items: center; margin-top: 16px; }
    .empty p { margin: 0; }
    a { color: var(--mat-sys-primary); }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class CardChargesPage implements OnInit {
  private readonly api = inject(CardsApi);
  private readonly router = inject(Router);
  private readonly me = inject(AuthService).user;
  protected readonly cards = computed(() => this.me()?.cardLast4s ?? []);
  protected readonly open = signal<CardTxn[]>([]);
  protected readonly matched = signal<CardTxn[]>([]);
  protected readonly openLabel = computed(() => {
    const n = this.open().length;
    return n ? `${n} · ${formatInr(this.open().reduce((s, t) => s + t.amountPaise, 0))}` : '0';
  });
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;
  protected readonly date = shortDate;

  async ngOnInit() {
    try {
      const [open, matched] = await Promise.all([this.api.mine({ status: 'unmatched', pageSize: 100 }), this.api.mine({ status: 'matched', pageSize: 10 })]);
      this.open.set(open.items);
      this.matched.set(matched.items);
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }

  /** New claim with this charge filled in as a company card bill. */
  protected claim(t: CardTxn) {
    void this.router.navigate(['/claims/new'], { queryParams: { cardDate: t.date, cardAmount: t.amountPaise, cardMerchant: titleCase(t.merchant) } });
  }
}

/** "SKYLINE AIRWAYS MUMBAI" → "Skyline Airways Mumbai" (statements shout). */
function titleCase(s: string) {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}
