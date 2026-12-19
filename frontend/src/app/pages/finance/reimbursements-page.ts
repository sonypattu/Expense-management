import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTabsModule } from '@angular/material/tabs';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { FinanceApi, type BatchSummary, type PayeeGroup } from '../../core/finance.api';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';

@Component({
  selector: 'app-reimbursements-page',
  imports: [DatePipe, RouterLink, MatTableModule, MatButtonModule, MatIconModule, MatCheckboxModule, MatTabsModule, MatProgressBarModule, MatSnackBarModule],
  template: `
    <h1>Reimbursements</h1>
    <p class="sub">Pay approved claims in batches: create a batch, download the payout file for your bank, then record the payment reference.</p>

    <mat-tab-group [selectedIndex]="tab()" (selectedIndexChange)="tab.set($event)" mat-stretch-tabs="false" mat-align-tabs="start" animationDuration="0ms">
      <mat-tab [label]="'Ready to pay (' + (ready()?.claimCount ?? 0) + ')'" />
      <mat-tab label="Payout batches" />
    </mat-tab-group>

    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

    @if (tab() === 0) {
      <div class="bar" [class.active]="selected().size > 0">
        @if (selected().size) {
          <span><strong>{{ selectedClaimIds().length }}</strong> claims for <strong>{{ selected().size }}</strong> {{ selected().size === 1 ? 'person' : 'people' }} · <strong>{{ money(selectedTotal()) }}</strong></span>
          <span class="spacer"></span>
          <button mat-button (click)="toggleAll(false)">Clear</button>
          <button mat-flat-button (click)="createBatch()" [disabled]="busy()"><mat-icon>playlist_add_check</mat-icon> Create payout batch</button>
        } @else {
          <span class="muted">{{ ready()?.claimCount ? 'Total approved and waiting: ' + money(ready()!.totalPaise) + '. Select people to pay.' : '' }}</span>
        }
      </div>
      <table mat-table [dataSource]="ready()?.groups ?? []" class="table">
        <ng-container matColumnDef="select">
          <th mat-header-cell *matHeaderCellDef>
            <mat-checkbox [checked]="allSelected()" [indeterminate]="selected().size > 0 && !allSelected()" (change)="toggleAll($event.checked)" aria-label="Select everyone" />
          </th>
          <td mat-cell *matCellDef="let g"><mat-checkbox [checked]="selected().has(g.employee.id)" (change)="toggle(g.employee.id, $event.checked)" [attr.aria-label]="'Select ' + g.employee.name" /></td>
        </ng-container>
        <ng-container matColumnDef="employee">
          <th mat-header-cell *matHeaderCellDef>Employee</th>
          <td mat-cell *matCellDef="let g"><div class="strong">{{ g.employee.name }}</div><div class="sub">{{ g.employee.employeeCode }} · {{ g.employee.departmentName }}</div></td>
        </ng-container>
        <ng-container matColumnDef="claims">
          <th mat-header-cell *matHeaderCellDef>Approved claims</th>
          <td mat-cell *matCellDef="let g">
            @for (c of g.claims; track c.id) {
              <a [routerLink]="['/claims', c.id]" class="claim-link">{{ c.number }} · {{ money(c.totalPaise) }}</a>
            }
          </td>
        </ng-container>
        <ng-container matColumnDef="total">
          <th mat-header-cell *matHeaderCellDef class="num">To pay</th>
          <td mat-cell *matCellDef="let g" class="num strong">{{ money(g.totalPaise) }}</td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="readyColumns"></tr>
        <tr mat-row *matRowDef="let row; columns: readyColumns"></tr>
        <tr class="mat-row" *matNoDataRow>
          <td class="mat-cell empty" [attr.colspan]="readyColumns.length">@if (!loading()) { <mat-icon aria-hidden="true">task_alt</mat-icon><div>Nothing waiting for payment.</div> }</td>
        </tr>
      </table>
    } @else {
      <table mat-table [dataSource]="batches()" class="table">
        <ng-container matColumnDef="number">
          <th mat-header-cell *matHeaderCellDef>Batch</th>
          <td mat-cell *matCellDef="let b"><a [routerLink]="['/reimbursements', b.id]" class="strong link">{{ b.number }}</a><div class="sub">Created {{ b.createdAt | date: 'd MMM y' }}@if (b.createdBy) { by {{ b.createdBy }} }</div></td>
        </ng-container>
        <ng-container matColumnDef="people">
          <th mat-header-cell *matHeaderCellDef class="num">People</th>
          <td mat-cell *matCellDef="let b" class="num">{{ b.employeeCount }}</td>
        </ng-container>
        <ng-container matColumnDef="claims">
          <th mat-header-cell *matHeaderCellDef class="num">Claims</th>
          <td mat-cell *matCellDef="let b" class="num">{{ b.claimCount }}</td>
        </ng-container>
        <ng-container matColumnDef="total">
          <th mat-header-cell *matHeaderCellDef class="num">Total</th>
          <td mat-cell *matCellDef="let b" class="num strong">{{ money(b.totalPaise) }}</td>
        </ng-container>
        <ng-container matColumnDef="status">
          <th mat-header-cell *matHeaderCellDef>Status</th>
          <td mat-cell *matCellDef="let b">
            <span class="pill" [class.paid]="b.status === 'paid'">{{ b.status === 'paid' ? 'Paid' : 'Draft, not paid yet' }}</span>
            @if (b.paidAt) { <div class="sub">{{ b.paidAt | date: 'd MMM y' }} · {{ b.paymentReference }}</div> }
          </td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="batchColumns"></tr>
        <tr mat-row *matRowDef="let row; columns: batchColumns" class="clickable" (click)="openBatch(row.id)"></tr>
        <tr class="mat-row" *matNoDataRow><td class="mat-cell empty" [attr.colspan]="batchColumns.length">@if (!loading()) { No payout batches yet. }</td></tr>
      </table>
    }
  `,
  styles: `
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); margin: 2px 0 0; }
    h1 + .sub { font: var(--mat-sys-body-medium); margin: 4px 0 12px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .bar { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 4px 12px; margin: 12px 0 4px; border-radius: 12px; background: var(--mat-sys-surface-container-low); flex-wrap: wrap; }
    .bar.active { background: var(--mat-sys-secondary-container); }
    .spacer { flex: 1; }
    .table { width: 100%; }
    .strong { font-weight: 500; }
    .num { text-align: right; }
    .link { color: inherit; text-decoration: none; }
    .link:hover { text-decoration: underline; }
    .claim-link { display: block; font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); text-decoration: none; }
    .claim-link:hover { text-decoration: underline; }
    .pill { padding: 2px 10px; border-radius: 12px; font: var(--mat-sys-label-medium); background: #fff0c2; color: #5c4400; }
    .pill.paid { background: #c8ecd2; color: #0f4d24; }
    .clickable { cursor: pointer; }
    .clickable:hover { background: var(--mat-sys-surface-container-low); }
    .empty { padding: 40px; text-align: center; color: var(--mat-sys-on-surface-variant); }
    .empty mat-icon { font-size: 40px; width: 40px; height: 40px; color: #1b6b3a; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class ReimbursementsPage implements OnInit {
  private readonly api = inject(FinanceApi);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  protected readonly readyColumns = ['select', 'employee', 'claims', 'total'];
  protected readonly batchColumns = ['number', 'people', 'claims', 'total', 'status'];
  protected readonly tab = signal(0);
  protected readonly ready = signal<{ groups: PayeeGroup[]; totalPaise: number; claimCount: number } | null>(null);
  protected readonly batches = signal<BatchSummary[]>([]);
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;

  private readonly selectedGroups = computed(() => (this.ready()?.groups ?? []).filter((g) => this.selected().has(g.employee.id)));
  protected readonly selectedClaimIds = computed(() => this.selectedGroups().flatMap((g) => g.claims.map((c) => c.id)));
  protected readonly selectedTotal = computed(() => this.selectedGroups().reduce((s, g) => s + g.totalPaise, 0));
  protected readonly allSelected = computed(() => !!this.ready()?.groups.length && this.ready()!.groups.every((g) => this.selected().has(g.employee.id)));

  ngOnInit() {
    void this.load();
  }

  protected toggle(id: string, on: boolean) {
    this.selected.update((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }
  protected toggleAll(on: boolean) {
    this.selected.set(on ? new Set((this.ready()?.groups ?? []).map((g) => g.employee.id)) : new Set());
  }

  protected async createBatch() {
    this.busy.set(true);
    try {
      const batch = await this.api.createBatch(this.selectedClaimIds());
      this.snack.open(`Created ${batch.number} for ${formatInr(batch.totalPaise)}${batch.skipped ? ` (${batch.skipped} claim(s) were already being paid)` : ''}`, undefined, { duration: 5000 });
      await this.router.navigate(['/reimbursements', batch.id]);
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  protected openBatch(id: string) {
    void this.router.navigate(['/reimbursements', id]);
  }

  private async load() {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [ready, batches] = await Promise.all([this.api.readyToPay(), this.api.batches()]);
      this.ready.set(ready);
      this.batches.set(batches.items);
      this.selected.set(new Set());
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
