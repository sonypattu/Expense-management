import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { startWith } from 'rxjs';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatBadgeModule } from '@angular/material/badge';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NotificationsService, type AppNotification } from '../core/notifications.service';
import { ClaimsApi } from '../core/claims.api';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatListModule } from '@angular/material/list';
import { MatIconModule } from '@angular/material/icon';
import { MatChipsModule } from '@angular/material/chips';
import { MatMenuModule } from '@angular/material/menu';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { HealthService, type ApiStatus } from '../core/health.service';
import { AuthService } from '../core/auth.service';
import { CardsApi } from '../core/cards.api';
import { ROLE_LABELS, type Role } from '../core/models';

export interface NavItem {
  path: string;
  label: string;
  icon: string;
  /** Visible to users with at least one of these roles; empty = everyone. */
  roles: Role[];
  /** Only for people with a company card. */
  cardholders?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { path: '/dashboard', label: 'Dashboard', icon: 'dashboard', roles: [] },
  { path: '/claims', label: 'My claims', icon: 'receipt_long', roles: [] },
  { path: '/card-charges', label: 'My card charges', icon: 'credit_card', roles: [], cardholders: true },
  { path: '/approvals', label: 'Approvals', icon: 'fact_check', roles: ['manager', 'finance'] },
  { path: '/reimbursements', label: 'Reimbursements', icon: 'payments', roles: ['finance'] },
  { path: '/cards', label: 'Company cards', icon: 'credit_score', roles: ['finance'] },
  { path: '/budgets', label: 'Budgets', icon: 'savings', roles: ['manager', 'finance'] },
  { path: '/reports', label: 'Reports', icon: 'bar_chart', roles: ['manager', 'finance'] },
  { path: '/settings', label: 'Settings', icon: 'tune', roles: ['admin', 'finance'] },
];

export const visibleNav = (roles: Role[], hasCard = false) =>
  NAV_ITEMS.filter((i) => (i.roles.length === 0 || i.roles.some((r) => roles.includes(r))) && (!i.cardholders || hasCard));

@Component({
  selector: 'app-shell',
  imports: [
    DatePipe, RouterOutlet, RouterLink, RouterLinkActive, MatToolbarModule, MatSidenavModule, MatListModule,
    MatIconModule, MatChipsModule, MatMenuModule, MatButtonModule, MatDividerModule, MatBadgeModule, MatTooltipModule,
  ],
  template: `
    <mat-toolbar class="toolbar">
      <mat-icon aria-hidden="true">account_balance_wallet</mat-icon>
      <span class="brand">Expense Manager</span>
      @if (user(); as u) {
        <span class="org">{{ u.org.name }}</span>
      }
      <span class="spacer"></span>
      <mat-chip-set aria-label="API status">
        <mat-chip [class]="'status-' + apiStatus()" disableRipple>API: {{ apiStatus() }}</mat-chip>
      </mat-chip-set>
      @if (user()) {
        <button mat-icon-button [matMenuTriggerFor]="bellMenu" class="bell" (menuOpened)="notifications.refresh()"
                [attr.aria-label]="unread() ? 'Notifications, ' + unread() + ' unread' : 'Notifications'" matTooltip="Notifications">
          <mat-icon [matBadge]="unread() || null" matBadgeSize="medium" matBadgeColor="warn" [matBadgeHidden]="!unread()" aria-hidden="true">notifications</mat-icon>
        </button>
        <mat-menu #bellMenu="matMenu" xPosition="before" class="bell-menu">
          <div class="bell-head">
            <span class="bell-title">Notifications</span>
            @if (unread()) {
              <button mat-button (click)="$event.stopPropagation(); notifications.markAllRead()">Mark all read</button>
            }
          </div>
          <mat-divider />
          @for (n of notificationItems(); track n.id) {
            <button mat-menu-item class="note" [class.unread]="!n.read" (click)="openNotification(n)">
              <mat-icon>{{ noteIcon(n.type) }}</mat-icon>
              <span class="note-text">
                <span class="note-title">{{ n.title }}</span>
                @if (n.body) { <span class="note-body">{{ n.body }}</span> }
                <span class="note-time">{{ n.createdAt | date: 'd MMM, h:mm a' }}</span>
              </span>
            </button>
          } @empty {
            <div class="note-empty">No notifications yet</div>
          }
        </mat-menu>
      }
      @if (user(); as u) {
        <button mat-button [matMenuTriggerFor]="userMenu" class="user-button" aria-label="Account menu">
          <span class="avatar" aria-hidden="true">{{ initials() }}</span>
          <span class="user-name">{{ u.name }}</span>
          <mat-icon iconPositionEnd>expand_more</mat-icon>
        </button>
        <mat-menu #userMenu="matMenu" xPosition="before">
          <div class="menu-header">
            <div class="menu-name">{{ u.name }}</div>
            <div class="menu-sub">{{ u.email }}</div>
            <div class="menu-sub">{{ roleLabels() }} · {{ u.department?.name }}</div>
            @if (u.manager) {
              <div class="menu-sub">Reports to {{ u.manager.name }}</div>
            }
          </div>
          <mat-divider />
          <button mat-menu-item (click)="logout()">
            <mat-icon>logout</mat-icon>
            <span>Sign out</span>
          </button>
        </mat-menu>
      }
    </mat-toolbar>

    <mat-sidenav-container class="container">
      <mat-sidenav mode="side" opened class="sidenav">
        <mat-nav-list>
          @for (item of nav(); track item.path) {
            <a mat-list-item [routerLink]="item.path" routerLinkActive #rla="routerLinkActive" [activated]="rla.isActive">
              <mat-icon matListItemIcon aria-hidden="true">{{ item.icon }}</mat-icon>
              <span matListItemTitle class="nav-title">
                {{ item.label }}
                @if (item.path === '/approvals' && pendingApprovals()) {
                  <span class="count-pill"><span class="cdk-visually-hidden">, </span>{{ pendingApprovals() }}<span class="cdk-visually-hidden"> waiting</span></span>
                }
                @if (item.path === '/card-charges' && openCardCharges()) {
                  <span class="count-pill"><span class="cdk-visually-hidden">, </span>{{ openCardCharges() }}<span class="cdk-visually-hidden"> need a claim</span></span>
                }
              </span>
            </a>
          }
        </mat-nav-list>
      </mat-sidenav>
      <mat-sidenav-content class="content">
        <router-outlet />
      </mat-sidenav-content>
    </mat-sidenav-container>
  `,
  styles: `
    :host { display: flex; flex-direction: column; height: 100%; }
    .toolbar { gap: 8px; border-bottom: 1px solid var(--mat-sys-outline-variant); }
    .brand { font: var(--mat-sys-title-large); }
    .org { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); margin-left: 8px; padding-left: 12px; border-left: 1px solid var(--mat-sys-outline-variant); }
    .spacer { flex: 1; }
    .container { flex: 1; }
    .sidenav { width: 220px; border-right: 1px solid var(--mat-sys-outline-variant); --mat-sidenav-container-shape: 0; }
    .content { padding: 24px; }
    .status-ok { --mat-chip-elevated-container-color: #d8f3dc; }
    .status-degraded { --mat-chip-elevated-container-color: #ffe8a3; }
    .status-offline { --mat-chip-elevated-container-color: #ffd6d6; }
    .user-button { margin-left: 8px; }
    .avatar { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container); font: var(--mat-sys-label-medium); margin-right: 8px; }
    .menu-header { padding: 12px 16px; min-width: 240px; }
    .menu-name { font: var(--mat-sys-title-small); }
    .menu-sub { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .bell { margin-left: 4px; }
    .bell-head { display: flex; align-items: center; justify-content: space-between; padding: 4px 8px 4px 16px; min-width: 320px; }
    .bell-title { font: var(--mat-sys-title-small); }
    .note { height: auto !important; min-height: 64px; padding-top: 8px; padding-bottom: 8px; white-space: normal; }
    .note.unread { background: var(--mat-sys-secondary-container); }
    .note-text { display: flex; flex-direction: column; gap: 2px; max-width: 320px; }
    .note-title { font: var(--mat-sys-label-large); line-height: 1.3; }
    .note-body { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); line-height: 1.35; }
    .note-time { font: var(--mat-sys-label-small); color: var(--mat-sys-on-surface-variant); }
    .note-empty { padding: 24px 16px; color: var(--mat-sys-on-surface-variant); text-align: center; }
    .nav-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .count-pill { display: inline-block; min-width: 20px; box-sizing: border-box; text-align: center; background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); border-radius: 10px; padding: 0 7px; font: var(--mat-sys-label-medium); line-height: 20px; }
    @media (max-width: 720px) { .user-name, .org { display: none; } }
  `,
})
export class Shell {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly claimsApi = inject(ClaimsApi);
  private readonly cardsApi = inject(CardsApi);
  protected readonly notifications = inject(NotificationsService);
  protected readonly user = this.auth.user;
  protected readonly unread = this.notifications.unread;
  protected readonly notificationItems = this.notifications.items;
  protected readonly pendingApprovals = signal(0);
  protected readonly openCardCharges = signal(0);

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.notifications.start(destroyRef);
    void this.refreshPending();
    // keep the approvals count fresh as people move around (and after decisions)
    this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed(destroyRef))
      .subscribe(() => void this.refreshPending());
  }

  protected noteIcon(type: string) {
    return (
      ({ approval_requested: 'fact_check', claim_approved: 'thumb_up', claim_finance_approved: 'verified', claim_returned: 'undo', claim_rejected: 'block', claim_withdrawn: 'remove_done', claim_reimbursed: 'payments', budget_alert: 'savings', card_charges: 'credit_card' }) as Record<string, string>
    )[type] ?? 'notifications';
  }

  protected openNotification(n: AppNotification) {
    void this.notifications.markRead(n);
    if (n.link) void this.router.navigateByUrl(n.link);
  }

  private async refreshPending() {
    try {
      if (this.auth.hasRole('manager', 'finance')) this.pendingApprovals.set((await this.claimsApi.inbox()).total);
      if (this.user()?.cardLast4s?.length) this.openCardCharges.set((await this.cardsApi.mySummary()).unmatched.count);
    } catch {
      /* badges are a convenience only */
    }
  }
  protected readonly nav = computed(() => visibleNav(this.user()?.roles ?? [], (this.user()?.cardLast4s?.length ?? 0) > 0));
  protected readonly initials = computed(() =>
    (this.user()?.name ?? '')
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join(''),
  );
  protected readonly roleLabels = computed(() => {
    const roles = this.user()?.roles ?? [];
    const main = roles.filter((r) => r !== 'employee');
    return (main.length ? main : roles).map((r) => ROLE_LABELS[r]).join(', ');
  });
  protected readonly apiStatus = toSignal(
    inject(HealthService)
      .status()
      .pipe(startWith<ApiStatus | 'checking'>('checking')),
    { requireSync: true },
  );

  protected logout() {
    void this.auth.logout();
  }
}
