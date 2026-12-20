import { Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { OrgApi } from '../../core/org.api';
import { toApiError } from '../../core/api-error';
import type { Department, InviteResponse, Role, UserRow } from '../../core/models';

export interface UserDialogData {
  user?: UserRow; // edit mode when present
  departments: Department[];
  users: UserRow[];
}

export type UserDialogResult = { kind: 'invited'; invite: InviteResponse } | { kind: 'updated'; user: UserRow };

const EXTRA_ROLES: { role: Role; label: string; hint: string }[] = [
  { role: 'manager', label: 'Manager', hint: 'Approves claims from their direct reports' },
  { role: 'finance', label: 'Finance', hint: 'Final approval, reimbursements, budgets and reports' },
  { role: 'admin', label: 'Admin', hint: 'Manages users, departments and settings' },
];

@Component({
  selector: 'app-user-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatCheckboxModule],
  template: `
    <h2 mat-dialog-title>{{ data.user ? 'Edit ' + data.user.name : 'Invite a user' }}</h2>
    <form [formGroup]="form" (ngSubmit)="save()" novalidate>
      <mat-dialog-content>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <mat-form-field appearance="outline">
          <mat-label>Full name</mat-label>
          <input matInput formControlName="name" />
        </mat-form-field>
        @if (!data.user) {
          <mat-form-field appearance="outline">
            <mat-label>Work email</mat-label>
            <input matInput type="email" formControlName="email" />
            @if (fieldErrors()['email']; as msg) {
              <mat-hint class="field-error">{{ msg }}</mat-hint>
            }
          </mat-form-field>
        }
        <mat-form-field appearance="outline">
          <mat-label>Department</mat-label>
          <mat-select formControlName="departmentId">
            @for (d of data.departments; track d.id) {
              <mat-option [value]="d.id">{{ d.name }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Reports to</mat-label>
          <mat-select formControlName="managerId">
            <mat-option [value]="null">No manager (claims go straight to finance)</mat-option>
            @for (m of managers; track m._id) {
              <mat-option [value]="m._id">{{ m.name }}</mat-option>
            }
          </mat-select>
          @if (fieldErrors()['managerId']; as msg) {
            <mat-hint class="field-error">{{ msg }}</mat-hint>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Employee code (optional)</mat-label>
          <input matInput formControlName="employeeCode" />
        </mat-form-field>
        @if (data.user) {
          <mat-form-field appearance="outline">
            <mat-label>Company cards (optional)</mat-label>
            <input matInput formControlName="cards" placeholder="Last 4 digits, e.g. 4021 or 4021, 7733" />
            <mat-hint>Only the last 4 digits. Used to match card statement charges to this person's claims.</mat-hint>
            @if (form.controls.cards.invalid) { <mat-error>Enter the last 4 digits of each card, separated by commas</mat-error> }
            @if (fieldErrors()['cardLast4s']; as msg) { <mat-hint class="field-error">{{ msg }}</mat-hint> }
          </mat-form-field>
        }

        <fieldset>
          <legend>Roles</legend>
          <p class="hint">Everyone is an employee and can submit expense claims.</p>
          @for (r of extraRoles; track r.role) {
            <mat-checkbox [checked]="roles().includes(r.role)" (change)="toggleRole(r.role, $event.checked)">
              {{ r.label }} <span class="hint">· {{ r.hint }}</span>
            </mat-checkbox>
          }
        </fieldset>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button mat-flat-button type="submit" [disabled]="busy()">{{ data.user ? 'Save' : 'Create invite' }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    mat-dialog-content { display: flex; flex-direction: column; min-width: min(480px, 80vw); }
    fieldset { border: none; padding: 0; margin: 4px 0 0; display: flex; flex-direction: column; }
    legend { font: var(--mat-sys-title-small); }
    .hint { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); margin: 2px 0 4px; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
    .field-error { color: var(--mat-sys-error); }
  `,
})
export class UserDialog {
  protected readonly data = inject<UserDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<UserDialog, UserDialogResult>);
  private readonly api = inject(OrgApi);
  protected readonly extraRoles = EXTRA_ROLES;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly roles = signal<Role[]>(this.data.user?.roles ?? ['employee']);

  /** Possible managers: active people with the manager or admin role, other than this user. */
  protected readonly managers = this.data.users.filter(
    (u) => u.status !== 'disabled' && u._id !== this.data.user?._id && u.roles.some((r) => r === 'manager' || r === 'admin'),
  );

  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [this.data.user?.name ?? '', [Validators.required, Validators.minLength(2)]],
    email: [this.data.user?.email ?? '', this.data.user ? [] : [Validators.required, Validators.email]],
    departmentId: [this.data.user?.departmentId ?? this.data.departments[0]?.id ?? '', Validators.required],
    managerId: [(this.data.user?.managerId ?? null) as string | null],
    employeeCode: [this.data.user?.employeeCode ?? ''],
    cards: [(this.data.user?.cardLast4s ?? []).join(', '), Validators.pattern(/^\s*(\d{4}\s*(,\s*\d{4}\s*)*)?$/)],
  });

  protected toggleRole(role: Role, on: boolean) {
    this.roles.update((rs) => (on ? [...new Set([...rs, role])] : rs.filter((r) => r !== role)));
  }

  protected async save() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.fieldErrors.set({});
    const v = this.form.getRawValue();
    const roles: Role[] = [...new Set<Role>(['employee', ...this.roles()])];
    try {
      if (this.data.user) {
        const user = await this.api.updateUser(this.data.user._id, {
          name: v.name,
          roles,
          departmentId: v.departmentId,
          managerId: v.managerId,
          employeeCode: v.employeeCode || null,
          cardLast4s: v.cards.split(',').map((c) => c.trim()).filter(Boolean),
        });
        this.ref.close({ kind: 'updated', user });
      } else {
        const invite = await this.api.invite({
          name: v.name,
          email: v.email,
          roles,
          departmentId: v.departmentId,
          managerId: v.managerId,
          employeeCode: v.employeeCode || undefined,
        });
        this.ref.close({ kind: 'invited', invite });
      }
    } catch (err) {
      const e = toApiError(err);
      this.error.set(e.message);
      this.fieldErrors.set(e.fields);
    } finally {
      this.busy.set(false);
    }
  }
}
