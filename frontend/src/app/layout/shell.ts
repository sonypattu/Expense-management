import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { startWith } from 'rxjs';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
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
import { ROLE_LABELS, type Role } from '../core/models';

export interface NavItem {
  path: string;
  label: string;
  icon: string;
  /** Visible to users with at least one of these roles; empty = everyone. */
  roles: Role[];
}

export const NAV_ITEMS: NavItem[] = [
  { path: '/dashboard', label: 'Dashboard', icon: 'dashboard', roles: [] },
  { path: '/claims', label: 'My claims', icon: 'receipt_long', roles: [] },
  { path: '/approvals', label: 'Approvals', icon: 'fact_check', roles: ['manager', 'finance'] },
  { path: '/reimbursements', label: 'Reimbursements', icon: 'payments', roles: ['finance'] },
  { path: '/budgets', label: 'Budgets', icon: 'savings', roles: ['manager', 'finance'] },
  { path: '/reports', label: 'Reports', icon: 'bar_chart', roles: ['manager', 'finance'] },
  { path: '/settings', label: 'Settings', icon: 'tune', roles: ['admin', 'finance'] },
];

export const visibleNav = (roles: Role[]) => NAV_ITEMS.filter((i) => i.roles.length === 0 || i.roles.some((r) => roles.includes(r)));

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet, RouterLink, RouterLinkActive, MatToolbarModule, MatSidenavModule, MatListModule,
    MatIconModule, MatChipsModule, MatMenuModule, MatButtonModule, MatDividerModule,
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
              <span matListItemTitle>{{ item.label }}</span>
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
    @media (max-width: 720px) { .user-name, .org { display: none; } }
  `,
})
export class Shell {
  private readonly auth = inject(AuthService);
  protected readonly user = this.auth.user;
  protected readonly nav = computed(() => visibleNav(this.user()?.roles ?? []));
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
