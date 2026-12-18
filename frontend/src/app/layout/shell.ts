import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { startWith } from 'rxjs';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatListModule } from '@angular/material/list';
import { MatIconModule } from '@angular/material/icon';
import { MatChipsModule } from '@angular/material/chips';
import { HealthService, type ApiStatus } from '../core/health.service';

export const NAV_ITEMS = [
  { path: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
  { path: '/claims', label: 'My claims', icon: 'receipt_long' },
  { path: '/approvals', label: 'Approvals', icon: 'fact_check' },
  { path: '/reimbursements', label: 'Reimbursements', icon: 'payments' },
  { path: '/budgets', label: 'Budgets', icon: 'savings' },
  { path: '/reports', label: 'Reports', icon: 'bar_chart' },
  { path: '/settings', label: 'Policies and settings', icon: 'tune' },
] as const;

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatToolbarModule,
    MatSidenavModule,
    MatListModule,
    MatIconModule,
    MatChipsModule,
  ],
  template: `
    <mat-toolbar class="toolbar">
      <mat-icon aria-hidden="true">account_balance_wallet</mat-icon>
      <span class="brand">Expense Manager</span>
      <span class="spacer"></span>
      <mat-chip-set aria-label="API status">
        <mat-chip [class]="'status-' + apiStatus()" disableRipple>
          API: {{ apiStatus() }}
        </mat-chip>
      </mat-chip-set>
    </mat-toolbar>

    <mat-sidenav-container class="container">
      <mat-sidenav mode="side" opened class="sidenav">
        <mat-nav-list>
          @for (item of nav; track item.path) {
            <a mat-list-item [routerLink]="item.path" routerLinkActive #rla="routerLinkActive"
               [activated]="rla.isActive">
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
    .spacer { flex: 1; }
    .container { flex: 1; }
    .sidenav {
      width: 220px;
      border-right: 1px solid var(--mat-sys-outline-variant);
      --mat-sidenav-container-shape: 0;
    }
    .content { padding: 24px; }
    .status-ok { --mat-chip-elevated-container-color: #d8f3dc; }
    .status-degraded { --mat-chip-elevated-container-color: #ffe8a3; }
    .status-offline { --mat-chip-elevated-container-color: #ffd6d6; }
  `,
})
export class Shell {
  protected readonly nav = NAV_ITEMS;
  protected readonly apiStatus = toSignal(
    inject(HealthService)
      .status()
      .pipe(startWith<ApiStatus | 'checking'>('checking')),
    { requireSync: true },
  );
}
