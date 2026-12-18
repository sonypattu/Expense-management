import { Component, OnInit, inject, signal } from '@angular/core';
import { AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { AuthService } from '../../core/auth.service';
import { toApiError } from '../../core/api-error';
import { AuthLayout } from './auth-layout';

const passwordsMatch = (group: AbstractControl): ValidationErrors | null =>
  group.get('password')?.value === group.get('confirm')?.value ? null : { mismatch: true };

@Component({
  selector: 'app-accept-invite',
  imports: [ReactiveFormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, MatProgressBarModule, AuthLayout],
  template: `
    <app-auth-layout heading="Join your team" [subheading]="invite() ? 'You have been invited to ' + invite()!.orgName : ''">
      @if (loading() || busy()) {
        <mat-progress-bar mode="indeterminate" />
      }
      @if (error()) {
        <p class="error" role="alert">{{ error() }}</p>
      }
      @if (invite(); as inv) {
        <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
          <p class="email">Signing in as <strong>{{ inv.email }}</strong></p>
          <mat-form-field appearance="outline">
            <mat-label>Your name</mat-label>
            <input matInput formControlName="name" autocomplete="name" />
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Choose a password</mat-label>
            <input matInput type="password" formControlName="password" autocomplete="new-password" />
            <mat-hint>At least 8 characters</mat-hint>
            @if (form.controls.password.invalid) {
              <mat-error>Use at least 8 characters</mat-error>
            }
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Confirm password</mat-label>
            <input matInput type="password" formControlName="confirm" autocomplete="new-password" />
          </mat-form-field>
          @if (form.hasError('mismatch') && form.controls.confirm.touched) {
            <p class="field-error">The passwords don't match</p>
          }
          <button mat-flat-button type="submit" [disabled]="busy()">Join and sign in</button>
        </form>
      } @else if (!loading()) {
        <p><a routerLink="/login">Go to sign in</a></p>
      }
    </app-auth-layout>
  `,
  styles: `
    form { display: flex; flex-direction: column; gap: 4px; }
    .email { margin: 0 0 16px; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
    .field-error { color: var(--mat-sys-error); margin: 0 0 8px; }
  `,
})
export class AcceptInvite implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private token = '';

  protected readonly form = inject(NonNullableFormBuilder).group(
    {
      name: ['', [Validators.required, Validators.minLength(2)]],
      password: ['', [Validators.required, Validators.minLength(8)]],
      confirm: ['', Validators.required],
    },
    { validators: passwordsMatch },
  );
  protected readonly invite = signal<{ name: string; email: string; orgName: string } | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  async ngOnInit() {
    this.token = this.route.snapshot.queryParamMap.get('token') ?? '';
    try {
      if (!this.token) throw new Error('missing');
      const inv = await this.auth.invitePreview(this.token);
      this.invite.set(inv);
      this.form.controls.name.setValue(inv.name);
    } catch (err) {
      this.error.set(this.token ? toApiError(err).message : 'This invitation link is incomplete. Open the full link you were sent.');
    } finally {
      this.loading.set(false);
    }
  }

  protected async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const { name, password } = this.form.getRawValue();
      await this.auth.acceptInvite(this.token, password, name);
      await this.router.navigateByUrl('/dashboard');
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}
