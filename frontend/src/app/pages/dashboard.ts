import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../core/auth.service';

/** Welcome page for now; the full dashboard with figures arrives in M5. */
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
          <mat-card-content>Submit bills with receipts and track them until they're reimbursed. Arrives in milestone M3.</mat-card-content>
          <mat-card-actions><a mat-button routerLink="/claims">Open my claims</a></mat-card-actions>
        </mat-card>

        @if (isApprover()) {
          <mat-card appearance="outlined">
            <mat-card-header><mat-icon mat-card-avatar>fact_check</mat-icon><mat-card-title>Approvals</mat-card-title></mat-card-header>
            <mat-card-content>Claims waiting for you, with policy issues already flagged. Arrives in milestone M4.</mat-card-content>
            <mat-card-actions><a mat-button routerLink="/approvals">Open approvals</a></mat-card-actions>
          </mat-card>
        }

        @if (isAdmin()) {
          <mat-card appearance="outlined">
            <mat-card-header><mat-icon mat-card-avatar>group_add</mat-icon><mat-card-title>Your team</mat-card-title></mat-card-header>
            <mat-card-content>Invite people, set their roles and managers, and organise departments.</mat-card-content>
            <mat-card-actions><a mat-button routerLink="/settings/users">Manage users</a></mat-card-actions>
          </mat-card>
        }
      </div>
    }
  `,
  styles: `
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { color: var(--mat-sys-on-surface-variant); margin: 4px 0 24px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
    mat-card-content { margin-top: 8px; }
  `,
})
export class Dashboard {
  private readonly auth = inject(AuthService);
  protected readonly user = this.auth.user;
  protected readonly firstName = computed(() => this.user()?.name.split(' ')[0] ?? '');
  protected readonly isApprover = computed(() => this.auth.hasRole('manager', 'finance'));
  protected readonly isAdmin = computed(() => this.auth.hasRole('admin'));
  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  });
}
