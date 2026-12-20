import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../core/auth.service';
import { ClaimsApi, type ClaimList, type ClaimStatus } from '../core/claims.api';
import { formatInr } from '../core/money';

/** Personal overview; company-wide figures and charts arrive with M5. */
@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, MatCardModule, MatButtonModule, MatIconModule],
  template: `
    @if (user(); as u) {
      <h1>{{ greeting() }}, {{ firstName() }}</h1>
      <p class="sub">{{ u.org.name }} · {{ u.department?.name }}</p>

      <div class="cards">
        <mat-card appearance="outlined">
          <mat-card-header><mat-icon mat-card-avatar>receipt_long</mat-icon><mat-card-title>Your expense claims</mat-card-title></mat-card-header>
          <mat-card-content>
            @if (claims(); as c) {
              @if (count(c, ['RETURNED'])) {
                <p class="attention"><mat-icon aria-hidden="true">undo</mat-icon> {{ count(c, ['RETURNED']) }} returned for changes</p>
              }
              <p><strong>{{ money(sum(c, ['SUBMITTED', 'MANAGER_APPROVED'])) }}</strong> waiting for approval</p>
              <p><strong>{{ money(owed(c, ['FINANCE_APPROVED'])) }}</strong> approved, to be paid back to you</p>
              @if (count(c, ['DRAFT'])) { <p class="muted">{{ count(c, ['DRAFT']) }} draft(s) not submitted yet</p> }
            } @else {
              <p class="muted">Submit bills with receipts and track them until they're reimbursed.</p>
            }
          </mat-card-content>
          <mat-card-actions>
            <a mat-flat-button routerLink="/claims/new"><mat-icon>add</mat-icon> New claim</a>
            <a mat-button routerLink="/claims">My claims</a>
          </mat-card-actions>
        </mat-card>

        @if (isApprover()) {
          <mat-card appearance="outlined">
            <mat-card-header><mat-icon mat-card-avatar>fact_check</mat-icon><mat-card-title>Approvals</mat-card-title></mat-card-header>
            <mat-card-content>
              @if (pending() === null) {
                <p class="muted">Claims waiting for your decision, with policy issues already flagged.</p>
              } @else if (pending() === 0) {
                <p class="ok"><mat-icon aria-hidden="true">task_alt</mat-icon> You're all caught up</p>
              } @else {
                <p class="big">{{ pending() }}</p>
                <p>claim{{ pending() === 1 ? '' : 's' }} waiting for you · {{ money(pendingTotal()) }}</p>
              }
            </mat-card-content>
            <mat-card-actions><a mat-button routerLink="/approvals">Open approvals</a></mat-card-actions>
          </mat-card>
        }

        @if (isAdmin()) {
          <mat-card appearance="outlined">
            <mat-card-header><mat-icon mat-card-avatar>group_add</mat-icon><mat-card-title>Your team</mat-card-title></mat-card-header>
            <mat-card-content><p class="muted">Invite people, set their roles and managers, and organise departments.</p></mat-card-content>
            <mat-card-actions><a mat-button routerLink="/settings/users">Manage users</a></mat-card-actions>
          </mat-card>
        }
      </div>
    }
  `,
  styles: `
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { color: var(--mat-sys-on-surface-variant); margin: 4px 0 24px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; align-items: start; }
    mat-card-content { margin-top: 8px; }
    mat-card-content p { margin: 4px 0; }
    mat-card-actions { gap: 8px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .big { font: var(--mat-sys-display-small); margin: 0 !important; }
    .attention, .ok { display: flex; align-items: center; gap: 6px; }
    .attention { color: #8a5300; font-weight: 500; }
    .ok { color: #1b6b3a; }
    .attention mat-icon, .ok mat-icon { font-size: 20px; width: 20px; height: 20px; }
  `,
})
export class Dashboard implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(ClaimsApi);
  protected readonly user = this.auth.user;
  protected readonly claims = signal<ClaimList | null>(null);
  protected readonly pending = signal<number | null>(null);
  protected readonly pendingTotal = signal(0);
  protected readonly money = formatInr;
  protected readonly firstName = computed(() => this.user()?.name.split(' ')[0] ?? '');
  protected readonly isApprover = computed(() => this.auth.hasRole('manager', 'finance'));
  protected readonly isAdmin = computed(() => this.auth.hasRole('admin'));
  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  });

  async ngOnInit() {
    this.api.list(undefined, 1, 1).then((c) => this.claims.set(c)).catch(() => undefined);
    if (this.isApprover()) {
      try {
        const inbox = await this.api.inbox();
        this.pending.set(inbox.total);
        this.pendingTotal.set(inbox.items.reduce((s, c) => s + c.totalPaise, 0));
      } catch {
        /* card falls back to its description */
      }
    }
  }

  protected count(c: ClaimList, statuses: ClaimStatus[]) {
    return statuses.reduce((s, st) => s + (c.byStatus[st]?.count ?? 0), 0);
  }
  /** Own-money amounts only: company card bills are never paid back. */
  protected owed(c: ClaimList, statuses: ClaimStatus[]) {
    return statuses.reduce((s, st) => s + (c.byStatus[st]?.reimbursablePaise ?? c.byStatus[st]?.totalPaise ?? 0), 0);
  }
  protected sum(c: ClaimList, statuses: ClaimStatus[]) {
    return statuses.reduce((s, st) => s + (c.byStatus[st]?.totalPaise ?? 0), 0);
  }
}
