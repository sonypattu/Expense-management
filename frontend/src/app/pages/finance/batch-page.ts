import { Component, OnInit, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { FinanceApi, saveBlob, type BatchDetail } from '../../core/finance.api';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';

@Component({
  selector: 'app-mark-paid-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2 mat-dialog-title>Record payment for {{ data.number }}</h2>
    <form [formGroup]="form" (ngSubmit)="save()" novalidate>
      <mat-dialog-content>
        <p>Do this after the bank has paid {{ money(data.totalPaise) }} to {{ data.employeeCount }} {{ data.employeeCount === 1 ? 'person' : 'people' }}. Their {{ data.claimCount }} claims will be marked as reimbursed and each person is notified.</p>
        @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
        <mat-form-field appearance="outline" class="full">
          <mat-label>Payment reference</mat-label>
          <input matInput formControlName="reference" placeholder="UTR or bank transaction ID" />
          @if (form.controls.reference.invalid) { <mat-error>Enter the bank reference</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline" class="full">
          <mat-label>Paid on</mat-label>
          <input matInput type="date" formControlName="paidOn" />
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button mat-flat-button type="submit" [disabled]="busy()">Mark as paid</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    mat-dialog-content { max-width: 480px; }
    .full { width: 100%; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class MarkPaidDialog {
  protected readonly data = inject<BatchDetail>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<MarkPaidDialog, BatchDetail>);
  private readonly api = inject(FinanceApi);
  protected readonly money = formatInr;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    reference: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(60)]],
    paidOn: [new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), Validators.required],
  });

  protected async save() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      const v = this.form.getRawValue();
      this.ref.close(await this.api.markPaid(this.data.id, v.reference.trim(), v.paidOn));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  selector: 'app-batch-page',
  imports: [DatePipe, RouterLink, MatTableModule, MatButtonModule, MatIconModule, MatCardModule, MatProgressBarModule, MatDialogModule, MatSnackBarModule],
  template: `
    <a mat-button routerLink="/reimbursements" class="back"><mat-icon>arrow_back</mat-icon> Reimbursements</a>
    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (batch(); as b) {
      <header class="header">
        <div>
          <h1>{{ b.number }}</h1>
          <p class="sub">
            <span class="pill" [class.paid]="b.status === 'paid'">{{ b.status === 'paid' ? 'Paid' : 'Draft, not paid yet' }}</span>
            Created {{ b.createdAt | date: 'd MMM y' }}@if (b.createdBy) { by {{ b.createdBy }} }
          </p>
        </div>
        <div class="actions">
          <button mat-stroked-button (click)="download()" [disabled]="busy()"><mat-icon>download</mat-icon> Payout file (CSV)</button>
          @if (b.status === 'draft') {
            <button mat-button (click)="remove()" [disabled]="busy()">Delete batch</button>
            <button mat-flat-button (click)="markPaid()" [disabled]="busy()"><mat-icon>payments</mat-icon> Mark as paid</button>
          }
        </div>
      </header>

      <div class="tiles">
        <mat-card appearance="outlined" class="tile"><span class="label">Total</span><span class="value">{{ money(b.totalPaise) }}</span></mat-card>
        <mat-card appearance="outlined" class="tile"><span class="label">People</span><span class="value">{{ b.employeeCount }}</span></mat-card>
        <mat-card appearance="outlined" class="tile"><span class="label">Claims</span><span class="value">{{ b.claimCount }}</span></mat-card>
        @if (b.status === 'paid') {
          <mat-card appearance="outlined" class="tile"><span class="label">Paid on {{ b.paidAt | date: 'd MMM y' }}</span><span class="value small">{{ b.paymentReference }}</span></mat-card>
        }
      </div>

      @if (b.status === 'draft') {
        <p class="hint"><mat-icon aria-hidden="true">info</mat-icon> Download the payout file and send it to your bank or payroll team. When the money has been paid, mark the batch as paid with the bank reference.</p>
      }

      <table mat-table [dataSource]="b.lines" class="table">
        <ng-container matColumnDef="employee">
          <th mat-header-cell *matHeaderCellDef>Employee</th>
          <td mat-cell *matCellDef="let l"><div class="strong">{{ l.employee.name }}</div><div class="sub">{{ l.employee.email }}</div></td>
        </ng-container>
        <ng-container matColumnDef="code">
          <th mat-header-cell *matHeaderCellDef>Code</th>
          <td mat-cell *matCellDef="let l">{{ l.employee.employeeCode || '—' }}</td>
        </ng-container>
        <ng-container matColumnDef="department">
          <th mat-header-cell *matHeaderCellDef>Department</th>
          <td mat-cell *matCellDef="let l">{{ l.employee.departmentName }}</td>
        </ng-container>
        <ng-container matColumnDef="claims">
          <th mat-header-cell *matHeaderCellDef>Claims</th>
          <td mat-cell *matCellDef="let l">@for (c of l.claims; track c.id) { <a [routerLink]="['/claims', c.id]" class="claim-link">{{ c.number }} · {{ c.title }}</a> }</td>
        </ng-container>
        <ng-container matColumnDef="amount">
          <th mat-header-cell *matHeaderCellDef class="num">Amount</th>
          <td mat-cell *matCellDef="let l" class="num strong">{{ money(l.totalPaise) }}</td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="columns"></tr>
        <tr mat-row *matRowDef="let row; columns: columns"></tr>
      </table>
    }
  `,
  styles: `
    :host { display: block; max-width: 1100px; }
    .back { margin: -8px 0 8px -8px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); margin: 4px 0 0; display: flex; gap: 8px; align-items: center; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .pill { padding: 2px 10px; border-radius: 12px; font: var(--mat-sys-label-medium); background: #fff0c2; color: #5c4400; }
    .pill.paid { background: #c8ecd2; color: #0f4d24; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; margin: 20px 0; }
    .tile { padding: 12px 16px; display: flex; flex-direction: column; gap: 4px; }
    .label { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .value { font: var(--mat-sys-title-large); }
    .value.small { font: var(--mat-sys-title-medium); font-family: monospace; }
    .hint { display: flex; gap: 8px; align-items: flex-start; color: var(--mat-sys-on-surface-variant); margin: 0 0 12px; }
    .table { width: 100%; }
    .strong { font-weight: 500; }
    .num { text-align: right; }
    .claim-link { display: block; font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); text-decoration: none; }
    .claim-link:hover { text-decoration: underline; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class BatchPage implements OnInit {
  readonly id = input.required<string>();
  private readonly api = inject(FinanceApi);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  private readonly router = inject(Router);
  protected readonly columns = ['employee', 'code', 'department', 'claims', 'amount'];
  protected readonly batch = signal<BatchDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;

  async ngOnInit() {
    try {
      this.batch.set(await this.api.batch(this.id()));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected async download() {
    const b = this.batch()!;
    try {
      saveBlob(await this.api.payoutFile(b.id), `${b.number}-payout.csv`);
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  protected markPaid() {
    this.dialog
      .open<MarkPaidDialog, BatchDetail, BatchDetail>(MarkPaidDialog, { data: this.batch()! })
      .afterClosed()
      .subscribe((paid) => {
        if (!paid) return;
        this.batch.set(paid);
        this.snack.open(`${paid.number} marked as paid. ${paid.employeeCount} ${paid.employeeCount === 1 ? 'person has' : 'people have'} been notified.`, undefined, { duration: 5000 });
      });
  }

  protected async remove() {
    const b = this.batch()!;
    if (!confirm(`Delete ${b.number}? Its claims go back to "Ready to pay".`)) return;
    this.busy.set(true);
    try {
      await this.api.deleteBatch(b.id);
      this.snack.open(`Deleted ${b.number}`, undefined, { duration: 3000 });
      await this.router.navigateByUrl('/reimbursements');
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    } finally {
      this.busy.set(false);
    }
  }
}
