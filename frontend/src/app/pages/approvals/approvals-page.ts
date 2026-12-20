import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTabsModule } from '@angular/material/tabs';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ClaimsApi, type InboxClaim } from '../../core/claims.api';
import { AuthService } from '../../core/auth.service';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';
import { ClaimStatusPill } from '../claims/claim-status';

const DAY = 86_400_000;

@Component({
  selector: 'app-approvals-page',
  imports: [
    DatePipe, RouterLink, MatTableModule, MatButtonModule, MatIconModule, MatCheckboxModule, MatTabsModule,
    MatProgressBarModule, MatTooltipModule, MatSnackBarModule, ClaimStatusPill,
  ],
  template: `
    <div class="header">
      <div>
        <h1>Approvals</h1>
        <p class="sub">{{ intro() }}</p>
      </div>
    </div>

    <mat-tab-group [selectedIndex]="tab()" (selectedIndexChange)="setTab($event)" mat-stretch-tabs="false" mat-align-tabs="start" animationDuration="0ms">
      <mat-tab [label]="'Waiting for me (' + inbox().length + ')'" />
      <mat-tab label="Decided by me" />
    </mat-tab-group>

    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

    @if (tab() === 0) {
      <div class="bulk" [class.active]="selected().size > 0">
        @if (selected().size) {
          <span>{{ selected().size }} selected · {{ money(selectedTotal()) }}</span>
          @if (selectedWithWarnings()) {
            <span class="warn"><mat-icon aria-hidden="true">warning</mat-icon> {{ selectedWithWarnings() }} with policy warnings</span>
          }
          <span class="spacer"></span>
          <button mat-button (click)="toggleAll(false)">Clear</button>
          <button mat-flat-button (click)="bulkApprove()" [disabled]="busy()"><mat-icon>done_all</mat-icon> Approve selected</button>
        } @else {
          <span class="muted">Select claims to approve several at once. Open a claim to return or reject it with a comment.</span>
        }
      </div>

      <table mat-table [dataSource]="inbox()" class="table">
        <ng-container matColumnDef="select">
          <th mat-header-cell *matHeaderCellDef>
            <mat-checkbox [checked]="allSelected()" [indeterminate]="selected().size > 0 && !allSelected()" (change)="toggleAll($event.checked)" aria-label="Select all claims" />
          </th>
          <td mat-cell *matCellDef="let c" (click)="$event.stopPropagation()">
            <mat-checkbox [checked]="selected().has(c.id)" (change)="toggle(c.id, $event.checked)" [attr.aria-label]="'Select ' + c.number" />
          </td>
        </ng-container>
        <ng-container matColumnDef="employee">
          <th mat-header-cell *matHeaderCellDef>Employee</th>
          <td mat-cell *matCellDef="let c"><div class="strong">{{ c.employee.name }}</div><div class="sub">{{ c.departmentName }}</div></td>
        </ng-container>
        <ng-container matColumnDef="claim">
          <th mat-header-cell *matHeaderCellDef>Claim</th>
          <td mat-cell *matCellDef="let c">
            <a [routerLink]="['/claims', c.id]" class="strong link" (click)="$event.stopPropagation()">{{ c.title }}</a>
            <div class="sub">{{ c.number }} · {{ c.itemCount }} {{ c.itemCount === 1 ? 'bill' : 'bills' }}</div>
          </td>
        </ng-container>
        <ng-container matColumnDef="step">
          <th mat-header-cell *matHeaderCellDef>Step</th>
          <td mat-cell *matCellDef="let c"><span class="step" [class.finance]="c.level === 'finance'">{{ c.level === 'finance' ? 'Finance approval' : 'Manager approval' }}</span></td>
        </ng-container>
        <ng-container matColumnDef="waiting">
          <th mat-header-cell *matHeaderCellDef>Waiting</th>
          <td mat-cell *matCellDef="let c" [class.overdue]="age(c.submittedAt) >= 3">{{ ageLabel(c.submittedAt) }}</td>
        </ng-container>
        <ng-container matColumnDef="flags">
          <th mat-header-cell *matHeaderCellDef>Policy</th>
          <td mat-cell *matCellDef="let c">
            @if (c.softViolations) {
              <span class="flag" [matTooltip]="c.softViolations + ' bill(s) over a policy limit, with the employee’s justification'"><mat-icon aria-hidden="true">warning</mat-icon> {{ c.softViolations }} over limit</span>
            } @else {
              <span class="ok"><mat-icon aria-hidden="true">check_circle</mat-icon> Within policy</span>
            }
          </td>
        </ng-container>
        <ng-container matColumnDef="amount">
          <th mat-header-cell *matHeaderCellDef class="num">Amount</th>
          <td mat-cell *matCellDef="let c" class="num strong">{{ money(c.totalPaise) }}</td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="inboxColumns"></tr>
        <tr mat-row *matRowDef="let row; columns: inboxColumns" class="clickable" (click)="open(row.id)"></tr>
        <tr class="mat-row" *matNoDataRow>
          <td class="mat-cell empty" [attr.colspan]="inboxColumns.length">
            @if (!loading()) { <mat-icon aria-hidden="true">task_alt</mat-icon><div>You're all caught up. Nothing is waiting for your approval.</div> }
          </td>
        </tr>
      </table>
    } @else {
      <table mat-table [dataSource]="history()" class="table">
        <ng-container matColumnDef="employee">
          <th mat-header-cell *matHeaderCellDef>Employee</th>
          <td mat-cell *matCellDef="let c"><div class="strong">{{ c.employee.name }}</div><div class="sub">{{ c.departmentName }}</div></td>
        </ng-container>
        <ng-container matColumnDef="claim">
          <th mat-header-cell *matHeaderCellDef>Claim</th>
          <td mat-cell *matCellDef="let c"><a [routerLink]="['/claims', c.id]" class="strong link">{{ c.title }}</a><div class="sub">{{ c.number }}</div></td>
        </ng-container>
        <ng-container matColumnDef="decision">
          <th mat-header-cell *matHeaderCellDef>My decision</th>
          <td mat-cell *matCellDef="let c">
            <span class="decision" [class]="'decision ' + c.myDecision.decision">{{ decisionLabel(c.myDecision.decision) }}</span>
            <span class="sub"> as {{ c.myDecision.level }} · {{ c.myDecision.at | date: 'd MMM, h:mm a' }}</span>
            @if (c.myDecision.comment) { <div class="sub comment">“{{ c.myDecision.comment }}”</div> }
          </td>
        </ng-container>
        <ng-container matColumnDef="status">
          <th mat-header-cell *matHeaderCellDef>Now</th>
          <td mat-cell *matCellDef="let c"><app-claim-status [status]="c.status" [reimbursablePaise]="c.reimbursablePaise" /></td>
        </ng-container>
        <ng-container matColumnDef="amount">
          <th mat-header-cell *matHeaderCellDef class="num">Amount</th>
          <td mat-cell *matCellDef="let c" class="num strong">{{ money(c.totalPaise) }}</td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="historyColumns"></tr>
        <tr mat-row *matRowDef="let row; columns: historyColumns" class="clickable" (click)="open(row.id)"></tr>
        <tr class="mat-row" *matNoDataRow><td class="mat-cell empty" [attr.colspan]="historyColumns.length">@if (!loading()) { No decisions yet. }</td></tr>
      </table>
    }
  `,
  styles: `
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); margin: 2px 0 0; }
    .header .sub { font: var(--mat-sys-body-medium); margin: 4px 0 12px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .bulk { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 4px 12px; margin: 12px 0 4px; border-radius: 12px; background: var(--mat-sys-surface-container-low); flex-wrap: wrap; }
    .bulk.active { background: var(--mat-sys-secondary-container); }
    .warn { display: inline-flex; align-items: center; gap: 4px; color: #8a5300; }
    .warn mat-icon, .flag mat-icon, .ok mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .spacer { flex: 1; }
    .table { width: 100%; }
    .strong { font-weight: 500; }
    .link { color: inherit; text-decoration: none; }
    .link:hover { text-decoration: underline; }
    .num { text-align: right; }
    .step { padding: 2px 8px; border-radius: 10px; font: var(--mat-sys-label-medium); background: #dbe8ff; color: #0b3a82; white-space: nowrap; }
    .step.finance { background: #e3f4d7; color: #245012; }
    .overdue { color: #8a5300; font-weight: 500; }
    .flag { display: inline-flex; align-items: center; gap: 4px; color: #8a5300; white-space: nowrap; }
    .ok { display: inline-flex; align-items: center; gap: 4px; color: #1b6b3a; white-space: nowrap; }
    .decision { font: var(--mat-sys-label-large); }
    .decision.approved { color: #1b6b3a; }
    .decision.returned { color: #8a5300; }
    .decision.rejected { color: var(--mat-sys-error); }
    .comment { font-style: italic; }
    .clickable { cursor: pointer; }
    .clickable:hover { background: var(--mat-sys-surface-container-low); }
    .empty { padding: 40px; text-align: center; color: var(--mat-sys-on-surface-variant); }
    .empty mat-icon { font-size: 40px; width: 40px; height: 40px; color: #1b6b3a; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class ApprovalsPage implements OnInit {
  private readonly api = inject(ClaimsApi);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  private readonly auth = inject(AuthService);
  protected readonly inboxColumns = ['select', 'employee', 'claim', 'step', 'waiting', 'flags', 'amount'];
  protected readonly historyColumns = ['employee', 'claim', 'decision', 'status', 'amount'];
  protected readonly tab = signal(0);
  protected readonly inbox = signal<InboxClaim[]>([]);
  protected readonly history = signal<InboxClaim[]>([]);
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;

  protected readonly allSelected = computed(() => this.inbox().length > 0 && this.inbox().every((c) => this.selected().has(c.id)));
  protected readonly selectedTotal = computed(() => this.inbox().filter((c) => this.selected().has(c.id)).reduce((s, c) => s + c.totalPaise, 0));
  protected readonly selectedWithWarnings = computed(() => this.inbox().filter((c) => this.selected().has(c.id) && c.softViolations > 0).length);
  protected readonly intro = computed(() => {
    const finance = this.auth.hasRole('finance');
    const manager = this.auth.hasRole('manager');
    if (finance && manager) return 'Claims from your team, and the shared finance queue for final approval.';
    if (finance) return 'The shared finance queue: claims approved by managers, and claims from people without a manager.';
    return 'Claims from your team waiting for your approval.';
  });

  ngOnInit() {
    void this.load();
  }

  protected setTab(i: number) {
    this.tab.set(i);
    if (i === 1 && !this.history().length) void this.loadHistory();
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
    this.selected.set(on ? new Set(this.inbox().map((c) => c.id)) : new Set());
  }

  protected age(submittedAt: string | null) {
    return submittedAt ? Math.floor((Date.now() - new Date(submittedAt).getTime()) / DAY) : 0;
  }
  protected ageLabel(submittedAt: string | null) {
    const d = this.age(submittedAt);
    return d === 0 ? 'Today' : d === 1 ? '1 day' : `${d} days`;
  }
  protected decisionLabel(d: string) {
    return ({ approved: 'Approved', returned: 'Returned', rejected: 'Rejected' } as Record<string, string>)[d] ?? d;
  }

  protected open(id: string) {
    void this.router.navigate(['/claims', id]);
  }

  protected async bulkApprove() {
    const ids = [...this.selected()];
    const warnings = this.selectedWithWarnings();
    if (warnings && !confirm(`${warnings} of these claims have bills over policy limits (with the employee's justification). Approve all ${ids.length}?`)) return;
    this.busy.set(true);
    try {
      const res = await this.api.bulkApprove(ids);
      const failed = res.results.filter((r) => !r.ok);
      this.snack.open(
        failed.length ? `Approved ${res.approved}. ${failed.length} could not be approved: ${failed[0].error}` : `Approved ${res.approved} claim${res.approved === 1 ? '' : 's'}`,
        'OK',
        { duration: failed.length ? 10000 : 4000 },
      );
      this.selected.set(new Set());
      this.history.set([]);
      await this.load();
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
      const res = await this.api.inbox();
      this.inbox.set(res.items);
      const ids = new Set(res.items.map((c) => c.id));
      this.selected.update((s) => new Set([...s].filter((id) => ids.has(id))));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadHistory() {
    this.loading.set(true);
    try {
      this.history.set((await this.api.history()).items);
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
