import { Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { AuthService } from '../../core/auth.service';
import { toApiError } from '../../core/api-error';
import { AuthLayout } from './auth-layout';

@Component({
  selector: 'app-signup',
  imports: [ReactiveFormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, MatProgressBarModule, AuthLayout],
  template: `
    <app-auth-layout heading="Create a company account" subheading="You'll be the administrator and can invite your team next">
      @if (busy()) {
        <mat-progress-bar mode="indeterminate" />
      }
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <mat-form-field appearance="outline">
          <mat-label>Company name</mat-label>
          <input matInput formControlName="companyName" autocomplete="organization" />
          @if (form.controls.companyName.invalid) {
            <mat-error>Enter your company name</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Your name</mat-label>
          <input matInput formControlName="name" autocomplete="name" />
          @if (form.controls.name.invalid) {
            <mat-error>Enter your name</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Work email</mat-label>
          <input matInput type="email" formControlName="email" autocomplete="email" />
          @if (fieldErrors()['email']; as msg) {
            <mat-hint class="field-error">{{ msg }}</mat-hint>
          } @else if (form.controls.email.invalid) {
            <mat-error>Enter a valid email address</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Password</mat-label>
          <input matInput type="password" formControlName="password" autocomplete="new-password" />
          <mat-hint>At least 8 characters</mat-hint>
          @if (form.controls.password.invalid) {
            <mat-error>Use at least 8 characters</mat-error>
          }
        </mat-form-field>
        <button mat-flat-button type="submit" [disabled]="busy()">Create account</button>
      </form>
      <p class="switch">Already have an account? <a routerLink="/login">Sign in</a></p>
    </app-auth-layout>
  `,
  styles: `
    form { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; margin: 0 0 12px; }
    .field-error { color: var(--mat-sys-error); }
    .switch { margin: 24px 0 0; text-align: center; }
  `,
})
export class Signup {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly form = inject(NonNullableFormBuilder).group({
    companyName: ['', [Validators.required, Validators.minLength(2)]],
    name: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});

  protected async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.fieldErrors.set({});
    try {
      await this.auth.signup(this.form.getRawValue());
      await this.router.navigateByUrl('/settings/users');
    } catch (err) {
      const e = toApiError(err);
      this.error.set(e.message);
      this.fieldErrors.set(e.fields);
    } finally {
      this.busy.set(false);
    }
  }
}
