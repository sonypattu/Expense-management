import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatPaginatorModule, type PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatCardModule } from '@angular/material/card';
import { ClaimsApi, type ClaimList, type ClaimStatus } from '../../core/claims.api';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';
import { ClaimStatusPill } from './claim-status';

const FILTERS: { value: string; label: string; statuses: ClaimStatus[] }[] = [
  { value: 'OPEN', label: 'Open', statuses: ['DRAFT', 'RETURNED', 'SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED'] },
  { value: 'DRAFT', label: 'Drafts', statuses: ['DRAFT'] },
  { value: 'RETURNED', label: 'Returned', statuses: ['RETURNED'] },
  { value: 'REIMBURSED', label: 'Reimbursed', statuses: ['REIMBURSED'] },
  { value: '', label: 'All', statuses: [] },
];

@Component({
  selector: 'app-claims-list',
  imports: [
    DatePipe, RouterLink, MatTableModule, MatButtonModule, MatIconModule, MatButtonToggleModule,
    MatPaginatorModule, MatProgressBarModule, MatTooltipModule, MatCardModule, ClaimStatusPill,
  ],
  template: `
    <div class="header">
      <h1>My claims</h1>
      <a mat-flat-button routerLink="/claims/new"><mat-icon>add</mat-icon> New claim</a>
    </div>

    <div class="stats">
      <mat-card appearance="outlined" class="stat">
        <span class="stat-label">Waiting for approval</span>
        <span class="stat-value">{{ money(sum(['SUBMITTED', 'MANAGER_APPROVED'])) }}</span>
      </mat-card>
      <mat-card appearance="outlined" class="stat">
        <span class="stat-label">Approved, to be paid</span>
        <span class="stat-value">{{ money(owed(['FINANCE_APPROVED'])) }}</span>
      </mat-card>
      <mat-card appearance="outlined" class="stat">
        <span class="stat-label">Needs your attention</span>
        <span class="stat-value">{{ count(['DRAFT', 'RETURNED']) }} <small>drafts and returned</small></span>
      </mat-card>
      <mat-card appearance="outlined" class="stat">
        <span class="stat-label">Reimbursed so far</span>
        <span class="stat-value">{{ money(owed(['REIMBURSED'])) }}</span>
      </mat-card>
    </div>

    <mat-button-toggle-group [value]="filter()" (change)="setFilter($event.value)" aria-label="Filter claims" hideSingleSelectionIndicator>
      @for (f of filters; track f.value) {
        <mat-button-toggle [value]="f.value">{{ f.label }} <span class="count">{{ f.value ? count(f.statuses, f.value === 'OPEN') : totalCount() }}</span></mat-button-toggle>
      }
    </mat-button-toggle-group>

    @if (loading()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    <table mat-table [dataSource]="data()?.items ?? []" class="table">
      <ng-container matColumnDef="number">
        <th mat-header-cell *matHeaderCellDef>Claim</th>
        <td mat-cell *matCellDef="let c">
          <a [routerLink]="['/claims', c.id]" class="title">{{ c.title }}</a>
          <div class="sub">{{ c.number }} · {{ c.itemCount }} {{ c.itemCount === 1 ? 'bill' : 'bills' }}</div>
        </td>
      </ng-container>
      <ng-container matColumnDef="date">
        <th mat-header-cell *matHeaderCellDef>Expense date</th>
        <td mat-cell *matCellDef="let c">{{ c.firstExpenseDate ? (c.firstExpenseDate | date: 'd MMM y') : '—' }}</td>
      </ng-container>
      <ng-container matColumnDef="amount">
        <th mat-header-cell *matHeaderCellDef class="num">Amount</th>
        <td mat-cell *matCellDef="let c" class="num">{{ money(c.totalPaise) }}</td>
      </ng-container>
      <ng-container matColumnDef="status">
        <th mat-header-cell *matHeaderCellDef>Status</th>
        <td mat-cell *matCellDef="let c">
          <app-claim-status [status]="c.status" [reimbursablePaise]="c.reimbursablePaise" />
          @if (c.hardViolations) {
            <mat-icon class="flag hard" [matTooltip]="c.hardViolations + ' problem(s) to fix before submitting'" aria-label="Problems to fix">error</mat-icon>
          } @else if (c.softViolations) {
            <mat-icon class="flag soft" [matTooltip]="c.softViolations + ' bill(s) over policy limits'" aria-label="Over policy limits">warning</mat-icon>
          }
          @if (c.currentApproverName) {
            <div class="sub">With {{ c.currentApproverName }}</div>
          }
        </td>
      </ng-container>
      <tr mat-header-row *matHeaderRowDef="columns"></tr>
      <tr mat-row *matRowDef="let row; columns: columns" class="clickable" (click)="open(row.id)"></tr>
      <tr class="mat-row" *matNoDataRow>
        <td class="mat-cell empty" [attr.colspan]="columns.length">
          @if (!loading()) {
            No claims here yet. <a routerLink="/claims/new">Create your first claim</a>
          }
        </td>
      </tr>
    </table>
    @if ((data()?.total ?? 0) > pageSize) {
      <mat-paginator [length]="data()?.total" [pageSize]="pageSize" [pageIndex]="page() - 1" (page)="onPage($event)" [hidePageSize]="true" />
    }
  `,
  styles: `
    .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .stat { padding: 12px 16px; display: flex; flex-direction: column; gap: 4px; }
    .stat-label { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .stat-value { font: var(--mat-sys-title-large); }
    .stat-value small { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    mat-button-toggle-group { margin-bottom: 12px; flex-wrap: wrap; }
    .count { margin-left: 6px; color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-label-small); }
    .table { width: 100%; }
    .title { font-weight: 500; color: inherit; text-decoration: none; }
    .title:hover { text-decoration: underline; }
    .sub { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .num { text-align: right; }
    .flag { vertical-align: middle; margin-left: 6px; font-size: 20px; width: 20px; height: 20px; }
    .flag.hard { color: var(--mat-sys-error); }
    .flag.soft { color: #b26a00; }
    .clickable { cursor: pointer; }
    .clickable:hover { background: var(--mat-sys-surface-container-low); }
    .empty { padding: 32px; text-align: center; color: var(--mat-sys-on-surface-variant); }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class ClaimsList implements OnInit {
  private readonly api = inject(ClaimsApi);
  private readonly router = inject(Router);
  protected readonly filters = FILTERS;
  protected readonly columns = ['number', 'date', 'amount', 'status'];
  protected readonly pageSize = 20;
  protected readonly filter = signal('OPEN');
  protected readonly page = signal(1);
  protected readonly data = signal<ClaimList | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly totalCount = computed(() => Object.values(this.data()?.byStatus ?? {}).reduce((s, v) => s + (v?.count ?? 0), 0));
  protected readonly money = formatInr;

  ngOnInit() {
    void this.load();
  }

  protected count(statuses: ClaimStatus[], open = false) {
    const by = this.data()?.byStatus ?? {};
    // in "Open", claims paid fully on the company card don't count: nothing is left to do
    return statuses.reduce((s, st) => s + (by[st]?.count ?? 0) - (open && st === 'FINANCE_APPROVED' ? (by[st]?.cardOnly ?? 0) : 0), 0);
  }
  /** Own-money amounts only: company card bills are never paid back. */
  protected owed(statuses: ClaimStatus[]) {
    const by = this.data()?.byStatus ?? {};
    return statuses.reduce((s, st) => s + (by[st]?.reimbursablePaise ?? by[st]?.totalPaise ?? 0), 0);
  }
  protected sum(statuses: ClaimStatus[]) {
    const by = this.data()?.byStatus ?? {};
    return statuses.reduce((s, st) => s + (by[st]?.totalPaise ?? 0), 0);
  }

  protected setFilter(value: string) {
    this.filter.set(value);
    this.page.set(1);
    void this.load();
  }

  protected onPage(e: PageEvent) {
    this.page.set(e.pageIndex + 1);
    void this.load();
  }

  protected open(id: string) {
    void this.router.navigate(['/claims', id]);
  }

  private async load() {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.data.set(await this.api.list(this.filter() || undefined, this.page(), this.pageSize));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
