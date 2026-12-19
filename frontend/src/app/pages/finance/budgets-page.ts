import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { FinanceApi, currentMonthIst, monthLabel, shiftMonth, type BudgetRow, type BudgetSummary } from '../../core/finance.api';
import { toApiError } from '../../core/api-error';
import { formatInr, rupeesToPaise } from '../../core/money';

const STATE_LABEL: Record<BudgetRow['state'], string> = { none: 'No budget', ok: 'On track', warning: '80% or more used', over: 'Over budget' };
const STATE_ICON: Record<BudgetRow['state'], string> = { none: 'remove', ok: 'check_circle', warning: 'warning', over: 'error' };

@Component({
  selector: 'app-budgets-page',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatTooltipModule, MatSnackBarModule],
  template: `
    <div class="header">
      <div>
        <h1>Budgets</h1>
        <p class="sub">Monthly spend per department, counted by bill date. <strong>Spent</strong> is approved by finance; <strong>waiting</strong> is still being approved.</p>
      </div>
      <div class="month-nav" role="group" aria-label="Choose month">
        <button mat-icon-button (click)="go(-1)" aria-label="Previous month"><mat-icon>chevron_left</mat-icon></button>
        <span class="month" aria-live="polite">{{ label() }}</span>
        <button mat-icon-button (click)="go(1)" aria-label="Next month"><mat-icon>chevron_right</mat-icon></button>
        @if (month() !== thisMonth) { <button mat-button (click)="setMonth(thisMonth)">This month</button> }
      </div>
    </div>

    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

    @if (summary(); as s) {
      <div class="toolbar">
        <div class="legend" aria-hidden="true">
          <span><i class="key spent"></i> Spent</span>
          <span><i class="key committed"></i> Waiting for approval</span>
        </div>
        <span class="spacer"></span>
        @if (s.canEdit && missingBudgets()) {
          <button mat-stroked-button (click)="copyLastMonth()" [disabled]="busy()"><mat-icon>content_copy</mat-icon> Copy {{ prevLabel() }} budgets</button>
        }
      </div>

      <div class="rows" role="table" aria-label="Budgets by department">
        <div class="row head" role="row">
          <span role="columnheader">Department</span>
          <span role="columnheader" class="num">Budget</span>
          <span role="columnheader" class="num">Spent</span>
          <span role="columnheader" class="num">Waiting</span>
          <span role="columnheader" class="num">Remaining</span>
          <span role="columnheader">Used</span>
        </div>
        @for (d of s.departments; track d.departmentId) {
          <div class="row" role="row" [class]="'row state-' + d.state">
            <span role="cell"><span class="strong">{{ d.departmentName }}</span>@if (d.headName) { <span class="sub block">{{ d.headName }}</span> }</span>
            <span role="cell" class="num budget-cell">
              @if (editing() === d.departmentId) {
                <span class="edit">
                  <span class="prefix">₹</span>
                  <input #amt type="number" min="0" step="100" [value]="d.budgetPaise === null ? '' : d.budgetPaise / 100" (keydown.enter)="save(d, amt.value)" (keydown.escape)="editing.set(null)" aria-label="Budget in rupees" />
                  <button mat-icon-button (click)="save(d, amt.value)" aria-label="Save budget"><mat-icon>check</mat-icon></button>
                </span>
              } @else {
                <span>{{ d.budgetPaise === null ? '—' : money(d.budgetPaise) }}</span>
                @if (s.canEdit) {
                  <button mat-icon-button class="pencil" (click)="editing.set(d.departmentId)" [attr.aria-label]="'Edit ' + d.departmentName + ' budget'"><mat-icon>edit</mat-icon></button>
                }
              }
            </span>
            <span role="cell" class="num">{{ money(d.spentPaise) }}</span>
            <span role="cell" class="num">{{ money(d.committedPaise) }}</span>
            <span role="cell" class="num" [class.negative]="(d.remainingPaise ?? 0) < 0">{{ d.remainingPaise === null ? '—' : money(d.remainingPaise) }}</span>
            <span role="cell" class="used">
              @if (d.budgetPaise !== null) {
                <span class="track" [matTooltip]="tooltip(d)" tabindex="0" [attr.aria-label]="tooltip(d)">
                  <span class="seg spent" [style.width.%]="share(d.spentPaise, d.budgetPaise)"></span>
                  @if (d.committedPaise > 0 && share(d.spentPaise, d.budgetPaise) < 100) {
                    <span class="seg committed" [style.width.%]="share(d.committedPaise, d.budgetPaise, d.spentPaise)"></span>
                  }
                </span>
                <span class="pct">{{ d.usedPercent }}%</span>
              }
              <span class="state"><mat-icon aria-hidden="true">{{ icon(d.state) }}</mat-icon>{{ stateLabel(d.state) }}</span>
            </span>
          </div>
        }
        <div class="row total" role="row">
          <span role="cell" class="strong">All departments</span>
          <span role="cell" class="num strong">{{ money(s.totals.budgetPaise) }}</span>
          <span role="cell" class="num strong">{{ money(s.totals.spentPaise) }}</span>
          <span role="cell" class="num strong">{{ money(s.totals.committedPaise) }}</span>
          <span role="cell" class="num strong">{{ money(s.totals.budgetPaise - s.totals.spentPaise - s.totals.committedPaise) }}</span>
          <span role="cell"></span>
        </div>
      </div>
      @if (!s.canEdit) { <p class="sub note">Budgets are set by finance. You'll get a notification when your department reaches 80% and 100%.</p> }
      @else { <p class="sub note">Finance and each department head get a notification when a department reaches 80% and 100% of its budget.</p> }
    }
  `,
  styles: `
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); margin: 4px 0 0; }
    .header .sub { font: var(--mat-sys-body-medium); max-width: 640px; }
    .block { display: block; margin: 0; }
    .month-nav { display: flex; align-items: center; gap: 4px; }
    .month { font: var(--mat-sys-title-medium); min-width: 140px; text-align: center; }
    .toolbar { display: flex; align-items: center; gap: 16px; margin: 20px 0 8px; flex-wrap: wrap; }
    .spacer { flex: 1; }
    .legend { display: flex; gap: 16px; font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .key { display: inline-block; width: 12px; height: 12px; border-radius: 3px; }
    .key.spent, .seg.spent { background: #257de0; }
    .key.committed, .seg.committed { background: #9cc3f0; }
    .rows { display: flex; flex-direction: column; }
    .row { display: grid; grid-template-columns: minmax(140px, 1.3fr) 150px 110px 110px 120px minmax(260px, 2fr); gap: 12px; align-items: center; padding: 10px 8px; border-bottom: 1px solid var(--mat-sys-outline-variant); }
    .row.head { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .row.total { border-bottom: none; }
    .strong { font-weight: 500; }
    .num { text-align: right; white-space: nowrap; }
    .negative { color: var(--mat-sys-error); font-weight: 500; }
    .pencil { transform: scale(0.8); margin: -8px -12px -8px -4px; opacity: 0.6; }
    .pencil:hover, .pencil:focus { opacity: 1; }
    .edit { display: inline-flex; align-items: center; gap: 2px; }
    .edit input { width: 90px; padding: 4px 6px; font: inherit; text-align: right; border: 1px solid var(--mat-sys-outline); border-radius: 6px; background: var(--mat-sys-surface); color: inherit; }
    .budget-cell { display: flex; justify-content: flex-end; align-items: center; gap: 4px; min-height: 40px; }
    .used { display: grid; grid-template-columns: 1fr 44px 136px; gap: 8px; align-items: center; }
    .track { display: flex; gap: 2px; height: 12px; background: var(--mat-sys-surface-container-high); border-radius: 6px; overflow: hidden; }
    .seg { height: 100%; }
    .seg:last-child { border-radius: 0 6px 6px 0; }
    .state-over .track { outline: 2px solid var(--mat-sys-error); outline-offset: 1px; }
    .pct { font: var(--mat-sys-label-medium); text-align: right; }
    .state { display: inline-flex; align-items: center; gap: 4px; font: var(--mat-sys-label-medium); white-space: nowrap; }
    .state mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .state-ok .state { color: #1b6b3a; }
    .state-warning .state { color: #8a5300; }
    .state-over .state { color: var(--mat-sys-error); }
    .state-none .state { color: var(--mat-sys-on-surface-variant); }
    .note { margin-top: 12px; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
    @media (max-width: 1000px) { .row { grid-template-columns: 1fr 1fr; } .row.head { display: none; } }
  `,
})
export class BudgetsPage implements OnInit {
  /** ?month=YYYY-MM (links from budget alerts) */
  readonly monthParam = input<string | undefined>(undefined, { alias: 'month' });
  private readonly api = inject(FinanceApi);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  protected readonly thisMonth = currentMonthIst();
  protected readonly month = signal(this.thisMonth);
  protected readonly summary = signal<BudgetSummary | null>(null);
  protected readonly editing = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;
  protected readonly label = computed(() => monthLabel(this.month()));
  protected readonly prevLabel = computed(() => monthLabel(shiftMonth(this.month(), -1)).split(' ')[0]);
  protected readonly missingBudgets = computed(() => this.summary()?.departments.some((d) => d.budgetPaise === null) ?? false);

  ngOnInit() {
    const m = this.monthParam();
    if (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) this.month.set(m);
    void this.load();
  }

  protected go(delta: number) {
    this.setMonth(shiftMonth(this.month(), delta));
  }
  protected setMonth(m: string) {
    this.month.set(m);
    this.editing.set(null);
    void this.router.navigate([], { queryParams: { month: m === this.thisMonth ? null : m }, replaceUrl: true });
    void this.load();
  }

  /** Width of a segment as a % of the budget, never past the end of the track. */
  protected share(paise: number, budget: number, before = 0) {
    if (budget <= 0) return paise > 0 ? 100 : 0;
    return Math.max(0, Math.min(100 - (before / budget) * 100, (paise / budget) * 100));
  }
  protected tooltip(d: BudgetRow) {
    return `${d.departmentName}: ${formatInr(d.spentPaise)} spent and ${formatInr(d.committedPaise)} waiting, of ${formatInr(d.budgetPaise ?? 0)} (${d.usedPercent}%)`;
  }
  protected stateLabel = (s: BudgetRow['state']) => STATE_LABEL[s];
  protected icon = (s: BudgetRow['state']) => STATE_ICON[s];

  protected async save(d: BudgetRow, value: string) {
    const paise = value.trim() === '' ? null : rupeesToPaise(value);
    if (value.trim() !== '' && paise === null) return;
    this.busy.set(true);
    try {
      this.summary.set({ ...(await this.api.setBudget(d.departmentId, this.month(), paise)), canEdit: true });
      this.editing.set(null);
      this.snack.open(paise === null ? `Removed ${d.departmentName}'s budget` : `${d.departmentName}: ${formatInr(paise)} for ${this.label()}`, undefined, { duration: 3000 });
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    } finally {
      this.busy.set(false);
    }
  }

  protected async copyLastMonth() {
    this.busy.set(true);
    try {
      const res = await this.api.copyBudgets(shiftMonth(this.month(), -1), this.month());
      this.summary.set({ ...res, canEdit: true });
      this.snack.open(res.copied ? `Copied ${res.copied} budget(s) from ${this.prevLabel()}` : `${this.prevLabel()} has no budgets to copy`, undefined, { duration: 3500 });
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    } finally {
      this.busy.set(false);
    }
  }

  private async load() {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.summary.set(await this.api.budgets(this.month()));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
