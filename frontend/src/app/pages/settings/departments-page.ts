import { Component, OnInit, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { OrgApi } from '../../core/org.api';
import { toApiError } from '../../core/api-error';
import type { Department, UserRow } from '../../core/models';

interface DeptDialogData {
  department?: Department;
  users: UserRow[];
}

@Component({
  selector: 'app-department-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule],
  template: `
    <h2 mat-dialog-title>{{ data.department ? 'Edit department' : 'Add department' }}</h2>
    <form [formGroup]="form" (ngSubmit)="save()" novalidate>
      <mat-dialog-content>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <mat-form-field appearance="outline">
          <mat-label>Name</mat-label>
          <input matInput formControlName="name" />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Code</mat-label>
          <input matInput formControlName="code" />
          <mat-hint>2–10 letters or digits, e.g. ENG</mat-hint>
          @if (fieldErrors()['code']; as msg) {
            <mat-error>{{ msg }}</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Cost centre (optional)</mat-label>
          <input matInput formControlName="costCentre" />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Head of department (optional)</mat-label>
          <mat-select formControlName="headUserId">
            <mat-option [value]="null">None</mat-option>
            @for (u of activeUsers; track u._id) {
              <mat-option [value]="u._id">{{ u.name }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button mat-flat-button type="submit" [disabled]="busy()">Save</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    mat-dialog-content { display: flex; flex-direction: column; min-width: min(420px, 80vw); }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class DepartmentDialog {
  protected readonly data = inject<DeptDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DepartmentDialog, boolean>);
  private readonly api = inject(OrgApi);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly activeUsers = this.data.users.filter((u) => u.status !== 'disabled');
  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [this.data.department?.name ?? '', [Validators.required, Validators.minLength(2)]],
    code: [this.data.department?.code ?? '', [Validators.required, Validators.pattern(/^[A-Za-z0-9-]{2,10}$/)]],
    costCentre: [this.data.department?.costCentre ?? ''],
    headUserId: [(this.data.department?.headUserId ?? null) as string | null],
  });

  protected async save() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    const v = this.form.getRawValue();
    const input = { name: v.name, code: v.code, costCentre: v.costCentre || null, headUserId: v.headUserId };
    try {
      if (this.data.department) await this.api.updateDepartment(this.data.department.id, input);
      else await this.api.createDepartment(input);
      this.ref.close(true);
    } catch (err) {
      const e = toApiError(err);
      this.error.set(e.message);
      this.fieldErrors.set(e.fields);
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  selector: 'app-departments-page',
  imports: [MatTableModule, MatButtonModule, MatIconModule, MatProgressBarModule, MatDialogModule, MatSnackBarModule, MatTooltipModule],
  template: `
    <div class="toolbar">
      <span class="count">{{ departments().length }} departments</span>
      <span class="spacer"></span>
      <button mat-flat-button (click)="open()"><mat-icon>add</mat-icon> Add department</button>
    </div>
    @if (loading()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }
    <table mat-table [dataSource]="departments()" class="table">
      <ng-container matColumnDef="name">
        <th mat-header-cell *matHeaderCellDef>Department</th>
        <td mat-cell *matCellDef="let d"><span class="name">{{ d.name }}</span> <span class="code">{{ d.code }}</span></td>
      </ng-container>
      <ng-container matColumnDef="costCentre">
        <th mat-header-cell *matHeaderCellDef>Cost centre</th>
        <td mat-cell *matCellDef="let d">{{ d.costCentre || '—' }}</td>
      </ng-container>
      <ng-container matColumnDef="head">
        <th mat-header-cell *matHeaderCellDef>Head</th>
        <td mat-cell *matCellDef="let d">{{ userName(d.headUserId) || '—' }}</td>
      </ng-container>
      <ng-container matColumnDef="people">
        <th mat-header-cell *matHeaderCellDef>People</th>
        <td mat-cell *matCellDef="let d">{{ d.userCount }}</td>
      </ng-container>
      <ng-container matColumnDef="actions">
        <th mat-header-cell *matHeaderCellDef><span class="cdk-visually-hidden">Actions</span></th>
        <td mat-cell *matCellDef="let d" class="actions">
          <button mat-icon-button (click)="open(d)" [attr.aria-label]="'Edit ' + d.name"><mat-icon>edit</mat-icon></button>
          <span [matTooltip]="d.userCount ? 'Move its people to another department first' : ''">
            <button mat-icon-button (click)="remove(d)" [disabled]="d.userCount > 0" [attr.aria-label]="'Delete ' + d.name"><mat-icon>delete</mat-icon></button>
          </span>
        </td>
      </ng-container>
      <tr mat-header-row *matHeaderRowDef="columns"></tr>
      <tr mat-row *matRowDef="let row; columns: columns"></tr>
    </table>
  `,
  styles: `
    .toolbar { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; }
    .count { color: var(--mat-sys-on-surface-variant); }
    .spacer { flex: 1; }
    .table { width: 100%; }
    .name { font-weight: 500; }
    .code { font: var(--mat-sys-label-small); color: var(--mat-sys-on-surface-variant); margin-left: 6px; }
    .actions { text-align: right; white-space: nowrap; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class DepartmentsPage implements OnInit {
  private readonly api = inject(OrgApi);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  protected readonly columns = ['name', 'costCentre', 'head', 'people', 'actions'];
  protected readonly departments = signal<Department[]>([]);
  private readonly users = signal<UserRow[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  ngOnInit() {
    void this.load();
  }

  protected userName = (id: string | null) => (id ? this.users().find((u) => u._id === id)?.name : '');

  protected open(department?: Department) {
    this.dialog
      .open<DepartmentDialog, DeptDialogData, boolean>(DepartmentDialog, { data: { department, users: this.users() } })
      .afterClosed()
      .subscribe((saved) => saved && this.load());
  }

  protected async remove(d: Department) {
    if (!confirm(`Delete the ${d.name} department?`)) return;
    try {
      await this.api.deleteDepartment(d.id);
      this.snack.open(`Deleted ${d.name}`, undefined, { duration: 3000 });
      await this.load();
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  private async load() {
    this.loading.set(true);
    try {
      const [depts, users] = await Promise.all([this.api.listDepartments(), this.api.listUsers()]);
      this.departments.set(depts.items);
      this.users.set(users.items);
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
