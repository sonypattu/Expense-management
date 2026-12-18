import { Component, input } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';

/** Centered card used by sign-in, sign-up and accept-invite. */
@Component({
  selector: 'app-auth-layout',
  imports: [MatCardModule, MatIconModule],
  template: `
    <main class="page">
      <div class="brand">
        <mat-icon aria-hidden="true">account_balance_wallet</mat-icon>
        <span>Expense Manager</span>
      </div>
      <mat-card appearance="outlined" class="card">
        <mat-card-header>
          <mat-card-title>{{ heading() }}</mat-card-title>
          @if (subheading()) {
            <mat-card-subtitle>{{ subheading() }}</mat-card-subtitle>
          }
        </mat-card-header>
        <mat-card-content>
          <ng-content />
        </mat-card-content>
      </mat-card>
      <ng-content select="[below]" />
    </main>
  `,
  styles: `
    .page { min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; padding: 24px; box-sizing: border-box; }
    .brand { display: flex; align-items: center; gap: 8px; font: var(--mat-sys-headline-small); }
    .card { width: 100%; max-width: 440px; }
    mat-card-header { margin-bottom: 16px; }
  `,
})
export class AuthLayout {
  readonly heading = input.required<string>();
  readonly subheading = input<string>();
}
