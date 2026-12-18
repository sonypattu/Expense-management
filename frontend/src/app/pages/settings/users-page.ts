import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { OrgApi } from '../../core/org.api';
import { AuthService } from '../../core/auth.service';
import { toApiError } from '../../core/api-error';
import { ROLE_LABELS, type Department, type UserRow } from '../../core/models';
import { UserDialog, type UserDialogData, type UserDialogResult } from './user-dialog';
import { InviteLinkDialog } from './invite-link-dialog';

@Component({
  selector: 'app-users-page',
  imports: [
    MatTableModule, MatButtonModule, MatIconModule, MatMenuModule, MatChipsModule, MatFormFieldModule,
    MatInputModule, MatProgressBarModule, MatDialogModule, MatSnackBarModule,
  ],
  template: `
    <div class="toolbar">
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="search">
        <mat-icon matPrefix>search</mat-icon>
        <mat-label>Search by name, email or code</mat-label>
        <input matInput [value]="query()" (input)="query.set($any($event.target).value)" />
      </mat-form-field>
      <span class="count">{{ filtered().length }} of {{ users().length }} people</span>
      <span class="spacer"></span>
      <button mat-flat-button (click)="openInvite()" [disabled]="!departments().length">
        <mat-icon>person_add</mat-icon> Invite user
      </button>
    </div>
    @if (loading()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    <table mat-table [dataSource]="filtered()" class="table">
      <ng-container matColumnDef="name">
        <th mat-header-cell *matHeaderCellDef>Name</th>
        <td mat-cell *matCellDef="let u">
          <div class="name">{{ u.name }} @if (u._id === me()?.id) { <span class="you">(you)</span> }</div>
          <div class="sub">{{ u.email }}@if (u.employeeCode) { · {{ u.employeeCode }} }</div>
        </td>
      </ng-container>
      <ng-container matColumnDef="roles">
        <th mat-header-cell *matHeaderCellDef>Roles</th>
        <td mat-cell *matCellDef="let u">
          <mat-chip-set aria-label="Roles">
            @for (r of mainRoles(u); track r) {
              <mat-chip disableRipple>{{ roleLabel(r) }}</mat-chip>
            }
          </mat-chip-set>
        </td>
      </ng-container>
      <ng-container matColumnDef="department">
        <th mat-header-cell *matHeaderCellDef>Department</th>
        <td mat-cell *matCellDef="let u">{{ deptName(u.departmentId) }}</td>
      </ng-container>
      <ng-container matColumnDef="manager">
        <th mat-header-cell *matHeaderCellDef>Reports to</th>
        <td mat-cell *matCellDef="let u">{{ userName(u.managerId) || '—' }}</td>
      </ng-container>
      <ng-container matColumnDef="status">
        <th mat-header-cell *matHeaderCellDef>Status</th>
        <td mat-cell *matCellDef="let u"><span class="status" [class]="'status ' + u.status">{{ statusLabel(u.status) }}</span></td>
      </ng-container>
      <ng-container matColumnDef="actions">
        <th mat-header-cell *matHeaderCellDef><span class="cdk-visually-hidden">Actions</span></th>
        <td mat-cell *matCellDef="let u">
          <button mat-icon-button [matMenuTriggerFor]="menu" [attr.aria-label]="'Actions for ' + u.name"><mat-icon>more_vert</mat-icon></button>
          <mat-menu #menu="matMenu" xPosition="before">
            <button mat-menu-item (click)="openEdit(u)"><mat-icon>edit</mat-icon>Edit</button>
            @if (u.status === 'invited') {
              <button mat-menu-item (click)="reinvite(u)"><mat-icon>link</mat-icon>New invitation link</button>
            }
            @if (u.status === 'active' && u._id !== me()?.id) {
              <button mat-menu-item (click)="setStatus(u, 'disabled')"><mat-icon>block</mat-icon>Disable</button>
            }
            @if (u.status === 'disabled') {
              <button mat-menu-item (click)="setStatus(u, 'active')"><mat-icon>check_circle</mat-icon>Re-enable</button>
            }
          </mat-menu>
        </td>
      </ng-container>
      <tr mat-header-row *matHeaderRowDef="columns"></tr>
      <tr mat-row *matRowDef="let row; columns: columns" [class.disabled-row]="row.status === 'disabled'"></tr>
      <tr class="mat-row" *matNoDataRow><td class="mat-cell empty" [attr.colspan]="columns.length">No people match "{{ query() }}"</td></tr>
    </table>
  `,
  styles: `
    .toolbar { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; flex-wrap: wrap; }
    .search { width: 320px; max-width: 100%; }
    .count { color: var(--mat-sys-on-surface-variant); }
    .spacer { flex: 1; }
    .table { width: 100%; }
    .name { font-weight: 500; }
    .you { color: var(--mat-sys-on-surface-variant); font-weight: 400; }
    .sub { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .status { padding: 2px 10px; border-radius: 12px; font: var(--mat-sys-label-medium); }
    .status.active { background: #d8f3dc; color: #1b4332; }
    .status.invited { background: #fff3c4; color: #5c4400; }
    .status.disabled { background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface-variant); }
    .disabled-row { opacity: 0.6; }
    .empty { padding: 24px; text-align: center; color: var(--mat-sys-on-surface-variant); }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class UsersPage implements OnInit {
  private readonly api = inject(OrgApi);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  protected readonly me = inject(AuthService).user;

  protected readonly columns = ['name', 'roles', 'department', 'manager', 'status', 'actions'];
  protected readonly users = signal<UserRow[]>([]);
  protected readonly departments = signal<Department[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q
      ? this.users().filter((u) => [u.name, u.email, u.employeeCode ?? ''].some((s) => s.toLowerCase().includes(q)))
      : this.users();
  });
  private readonly deptById = computed(() => new Map(this.departments().map((d) => [d.id, d.name])));
  private readonly userById = computed(() => new Map(this.users().map((u) => [u._id, u.name])));

  ngOnInit() {
    void this.load();
  }

  protected deptName = (id: string) => this.deptById().get(id) ?? '—';
  protected userName = (id?: string | null) => (id ? this.userById().get(id) : '');
  protected roleLabel = (r: keyof typeof ROLE_LABELS) => ROLE_LABELS[r];
  protected mainRoles = (u: UserRow) => {
    const main = u.roles.filter((r) => r !== 'employee');
    return main.length ? main : u.roles;
  };
  protected statusLabel = (s: UserRow['status']) => ({ active: 'Active', invited: 'Invited', disabled: 'Disabled' })[s];

  protected openInvite() {
    this.openDialog({ departments: this.departments(), users: this.users() });
  }

  protected openEdit(user: UserRow) {
    this.openDialog({ user, departments: this.departments(), users: this.users() });
  }

  protected async reinvite(u: UserRow) {
    try {
      this.dialog.open(InviteLinkDialog, { data: await this.api.reinvite(u._id) });
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  protected async setStatus(u: UserRow, status: 'active' | 'disabled') {
    try {
      await this.api.updateUser(u._id, { status });
      this.snack.open(status === 'disabled' ? `${u.name} can no longer sign in` : `${u.name} can sign in again`, undefined, { duration: 3000 });
      await this.load();
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  private openDialog(data: UserDialogData) {
    this.dialog
      .open<UserDialog, UserDialogData, UserDialogResult>(UserDialog, { data, autoFocus: 'first-tabbable' })
      .afterClosed()
      .subscribe((result) => {
        if (!result) return;
        if (result.kind === 'invited') this.dialog.open(InviteLinkDialog, { data: result.invite });
        else this.snack.open(`Saved ${result.user.name}`, undefined, { duration: 3000 });
        void this.load();
      });
  }

  private async load() {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [users, depts] = await Promise.all([this.api.listUsers(), this.api.listDepartments()]);
      this.users.set(users.items);
      this.departments.set(depts.items);
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
