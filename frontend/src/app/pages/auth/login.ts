import { Component, OnInit, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatDividerModule } from '@angular/material/divider';
import { AuthService, type DemoAccounts } from '../../core/auth.service';
import { toApiError } from '../../core/api-error';
import { ROLE_LABELS, type Role } from '../../core/models';
import { AuthLayout } from './auth-layout';

/** Which demo people get a one-click button, in this order. */
const FEATURED_DEMO = ['anita.rao@acme.example', 'rahul.mehta@acme.example', 'sneha.iyer@acme.example'];

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, MatIconModule, MatProgressBarModule, MatDividerModule, AuthLayout],
  template: `
    <app-auth-layout heading="Sign in" subheading="Expense claims, approvals and budgets in one place">
      @if (busy()) {
        <mat-progress-bar mode="indeterminate" />
      }
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <mat-form-field appearance="outline">
          <mat-label>Work email</mat-label>
          <input matInput type="email" formControlName="email" autocomplete="username" />
          @if (form.controls.email.hasError('email')) {
            <mat-error>Enter a valid email address</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Password</mat-label>
          <input matInput [type]="showPassword() ? 'text' : 'password'" formControlName="password" autocomplete="current-password" />
          <button mat-icon-button matSuffix type="button" (click)="showPassword.set(!showPassword())"
                  [attr.aria-label]="showPassword() ? 'Hide password' : 'Show password'">
            <mat-icon>{{ showPassword() ? 'visibility_off' : 'visibility' }}</mat-icon>
          </button>
        </mat-form-field>
        <button mat-flat-button type="submit" [disabled]="busy()">Sign in</button>
      </form>

      @if (demo(); as d) {
        @if (d.accounts.length) {
          <mat-divider />
          <section class="demo" aria-labelledby="demo-heading">
            <h2 id="demo-heading">Try the demo company</h2>
            <p class="hint">Acme Technologies (Demo). Every demo user's password is <code>{{ d.password }}</code>.</p>
            <div class="demo-buttons">
              @for (a of featured(d); track a.email) {
                <button mat-stroked-button type="button" (click)="demoLogin(a.email, d.password)" [disabled]="busy()">
                  <span class="who">{{ a.name }}</span>
                  <span class="role">{{ roleSummary(a.roles) }}</span>
                </button>
              }
            </div>
          </section>
        }
      }

      <p class="switch">New here? <a routerLink="/signup">Create a company account</a></p>
    </app-auth-layout>
  `,
  styles: `
    form { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; margin: 0 0 12px; }
    mat-divider { margin: 24px 0 16px; }
    .demo h2 { font: var(--mat-sys-title-small); margin: 0 0 4px; }
    .hint { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); margin: 0 0 12px; }
    .demo-buttons { display: grid; gap: 8px; }
    .demo-buttons button { height: auto; padding: 8px 16px; justify-content: flex-start; }
    .who { font-weight: 500; margin-right: 8px; }
    .role { color: var(--mat-sys-on-surface-variant); }
    .switch { margin: 24px 0 0; text-align: center; }
  `,
})
export class Login implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly showPassword = signal(false);
  protected readonly demo = signal<DemoAccounts | null>(null);

  ngOnInit() {
    this.auth.demoAccounts().then((d) => this.demo.set(d)).catch(() => this.demo.set(null));
  }

  protected featured(d: DemoAccounts) {
    return FEATURED_DEMO.map((e) => d.accounts.find((a) => a.email === e)).filter((a) => !!a);
  }

  protected roleSummary(roles: Role[]) {
    const main = roles.filter((r) => r !== 'employee');
    return (main.length ? main : roles).map((r) => ROLE_LABELS[r]).join(' · ');
  }

  protected demoLogin(email: string, password: string) {
    this.form.setValue({ email, password });
    void this.submit();
  }

  protected async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const { email, password } = this.form.getRawValue();
      await this.auth.login(email, password);
      const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
      await this.router.navigateByUrl(returnUrl?.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/dashboard');
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}
