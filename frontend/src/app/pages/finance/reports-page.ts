import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { AuthService } from '../../core/auth.service';
import { FinanceApi, saveBlob, type GroupBy, type ReportSummary, type SpendRow } from '../../core/finance.api';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';
import { BarChart, type BarDatum } from './bar-chart';

type Preset = 'this-month' | 'last-month' | 'this-quarter' | 'last-3' | 'this-fy';
const PRESETS: { id: Preset; label: string }[] = [
  { id: 'this-month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'this-quarter', label: 'This quarter' },
  { id: 'last-3', label: 'Last 3 months' },
  { id: 'this-fy', label: 'This financial year' },
];

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Date range for a preset, using today's date in India. Months are 1-based; the financial year starts in April. */
export function presetRange(preset: Preset, today = new Date()): { from: string; to: string } {
  const [y, m, d] = today.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).split('-').map(Number);
  const back = (months: number) => {
    const t = y * 12 + (m - 1) - months;
    return { y: Math.floor(t / 12), m: (t % 12) + 1 };
  };
  const end = ymd(y, m, d);
  switch (preset) {
    case 'this-month':
      return { from: ymd(y, m, 1), to: end };
    case 'last-month': {
      const p = back(1);
      return { from: ymd(p.y, p.m, 1), to: ymd(p.y, p.m, lastDay(p.y, p.m)) };
    }
    case 'this-quarter': {
      // Indian FY quarters: Apr-Jun, Jul-Sep, Oct-Dec, Jan-Mar
      const qStart = [1, 4, 7, 10].filter((s) => s <= m).pop()!;
      return { from: ymd(y, qStart, 1), to: end };
    }
    case 'last-3': {
      const p = back(2);
      return { from: ymd(p.y, p.m, 1), to: end };
    }
    case 'this-fy':
      return { from: ymd(m >= 4 ? y : y - 1, 4, 1), to: end };
  }
}

const fmtDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

@Component({
  selector: 'app-reports-page',
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatCardModule, MatProgressBarModule, MatSnackBarModule, BarChart],
  template: `
    <div class="header">
      <div>
        <h1>Reports</h1>
        <p class="sub">{{ scopeNote() }} Spend is counted by bill date. {{ rangeLabel() }}.</p>
      </div>
      <button mat-stroked-button (click)="exportCsv()" [disabled]="loading()"><mat-icon>download</mat-icon> Export CSV</button>
    </div>

    <div class="filters">
      <mat-button-toggle-group [value]="preset()" (change)="setPreset($event.value)" aria-label="Date range" hideSingleSelectionIndicator>
        @for (p of presets; track p.id) { <mat-button-toggle [value]="p.id">{{ p.label }}</mat-button-toggle> }
      </mat-button-toggle-group>
      <mat-button-toggle-group [value]="scope()" (change)="setScope($event.value)" aria-label="Which claims to include" hideSingleSelectionIndicator>
        <mat-button-toggle value="approved">Approved spend</mat-button-toggle>
        <mat-button-toggle value="all">Include pending</mat-button-toggle>
      </mat-button-toggle-group>
    </div>

    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

    @if (summary(); as s) {
      <div class="tiles">
        <mat-card appearance="outlined" class="tile">
          <span class="label">Approved spend</span><span class="value">{{ money(s.approvedPaise) }}</span>
          <span class="foot">{{ s.approvedClaims }} claims · {{ s.approvedBills }} bills</span>
        </mat-card>
        <mat-card appearance="outlined" class="tile">
          <span class="label">Reimbursed</span><span class="value">{{ money(s.reimbursedPaise) }}</span>
          <span class="foot">{{ money(s.awaitingPaymentPaise) }} approved, not yet paid</span>
        </mat-card>
        <mat-card appearance="outlined" class="tile">
          <span class="label">Waiting for approval</span><span class="value">{{ money(s.pendingApprovalPaise) }}</span>
          <span class="foot">{{ s.rejectedClaims }} rejected in this period</span>
        </mat-card>
        <mat-card appearance="outlined" class="tile">
          <span class="label">Average time to approve</span>
          <span class="value">{{ s.avgApprovalDays === null ? '—' : s.avgApprovalDays + ' days' }}</span>
          <span class="foot">{{ s.approvalSampleSize ? 'Submission to finance approval, ' + s.approvalSampleSize + ' claims' : 'No approved claims yet' }}</span>
        </mat-card>
        <mat-card appearance="outlined" class="tile">
          <span class="label">Bills over policy limit</span><span class="value">{{ s.overLimitPercent }}%</span>
          <span class="foot">Of approved bills; approvers saw a warning</span>
        </mat-card>
      </div>

      <div class="grid">
        <mat-card appearance="outlined" class="panel wide">
          <app-bar-chart title="Spend by month" orientation="vertical" labelHeader="Month" [data]="charts().month" />
        </mat-card>
        <mat-card appearance="outlined" class="panel"><app-bar-chart title="By category" labelHeader="Category" [data]="charts().category" /></mat-card>
        <mat-card appearance="outlined" class="panel"><app-bar-chart title="By department" labelHeader="Department" [data]="charts().department" /></mat-card>
        <mat-card appearance="outlined" class="panel"><app-bar-chart title="Top spenders" labelHeader="Employee" [data]="charts().employee" /></mat-card>
        <mat-card appearance="outlined" class="panel"><app-bar-chart title="Top 10 merchants" labelHeader="Merchant" [data]="charts().merchant" /></mat-card>
      </div>
    }
  `,
  styles: `
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); margin: 4px 0 0; }
    .filters { display: flex; gap: 12px; flex-wrap: wrap; margin: 16px 0 12px; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; margin-bottom: 16px; }
    .tile { padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; }
    .label { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .value { font: var(--mat-sys-headline-small); }
    .foot { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .panel { padding: 16px; }
    .panel.wide { grid-column: 1 / -1; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
  `,
})
export class ReportsPage implements OnInit {
  private readonly api = inject(FinanceApi);
  private readonly auth = inject(AuthService);
  private readonly snack = inject(MatSnackBar);
  protected readonly presets = PRESETS;
  protected readonly preset = signal<Preset>('last-3');
  protected readonly scope = signal<'approved' | 'all'>('approved');
  protected readonly summary = signal<ReportSummary | null>(null);
  private readonly spend = signal<Record<GroupBy, SpendRow[]>>({ month: [], category: [], department: [], employee: [], merchant: [] });
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;
  private readonly range = computed(() => presetRange(this.preset()));
  protected readonly rangeLabel = computed(() => `${fmtDate(this.range().from)} to ${fmtDate(this.range().to)}`);
  protected readonly scopeNote = computed(() => {
    const roles = this.auth.user()?.roles ?? [];
    return roles.includes('finance') || roles.includes('admin') ? 'Whole company.' : 'You and your team.';
  });

  protected readonly charts = computed(() => {
    const s = this.spend();
    const toBars = (rows: SpendRow[], limit?: number): BarDatum[] =>
      rows.slice(0, limit).map((r) => ({
        key: r.key,
        label: r.label,
        value: r.totalPaise,
        detail: `${r.billCount} ${r.billCount === 1 ? 'bill' : 'bills'} · ${r.claimCount} ${r.claimCount === 1 ? 'claim' : 'claims'}`,
      }));
    return {
      month: toBars(s.month),
      category: toBars(s.category),
      department: toBars(s.department),
      employee: toBars(s.employee, 10),
      merchant: toBars(s.merchant, 10),
    };
  });

  ngOnInit() {
    void this.load();
  }

  protected setPreset(p: Preset) {
    this.preset.set(p);
    void this.load();
  }
  protected setScope(s: 'approved' | 'all') {
    this.scope.set(s);
    void this.load();
  }

  protected async exportCsv() {
    const { from, to } = this.range();
    try {
      saveBlob(await this.api.spendCsv(from, to, this.scope()), `spend-${from}-to-${to}.csv`);
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  private async load() {
    const { from, to } = this.range();
    this.loading.set(true);
    this.error.set(null);
    try {
      const groups: GroupBy[] = ['month', 'category', 'department', 'employee', 'merchant'];
      const [summary, ...results] = await Promise.all([this.api.summary(from, to), ...groups.map((g) => this.api.spend(from, to, g, this.scope()))]);
      this.summary.set(summary);
      this.spend.set(Object.fromEntries(groups.map((g, i) => [g, results[i].rows])) as Record<GroupBy, SpendRow[]>);
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
