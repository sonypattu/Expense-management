import { Component, OnInit, inject, signal } from '@angular/core';
import { FormControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ClaimsApi, type Category, type PolicyRules } from '../../core/claims.api';
import { toApiError } from '../../core/api-error';
import { formatInr, paiseToRupees, rupeesToPaise } from '../../core/money';

/** Short, plain-language summary of a category's rules. */
export function ruleSummary(p: PolicyRules): string[] {
  if (p.blocked) return ['Not reimbursable'];
  const out: string[] = [];
  if (p.maxPerItemPaise != null) out.push(`Up to ${formatInr(p.maxPerItemPaise)} per bill`);
  if (p.maxPerDayPaise != null) out.push(`${formatInr(p.maxPerDayPaise)} per day`);
  if (p.maxPerMonthPaise != null) out.push(`${formatInr(p.maxPerMonthPaise)} per month`);
  if (p.receiptRequiredAbovePaise === 0) out.push('Receipt always');
  else if (p.receiptRequiredAbovePaise != null) out.push(`Receipt above ${formatInr(p.receiptRequiredAbovePaise)}`);
  if (p.maxAgeDays != null) out.push(`Within ${p.maxAgeDays} days`);
  if (p.requiresProject) out.push('Project code');
  return out.length ? out : ['No limits'];
}

const money = () => new FormControl<number | null>(null, [Validators.min(0), Validators.max(10_000_000)]);

@Component({
  selector: 'app-category-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatCheckboxModule],
  template: `
    <h2 mat-dialog-title>{{ data ? 'Edit ' + data.name : 'Add category' }}</h2>
    <form [formGroup]="form" (ngSubmit)="save()" novalidate>
      <mat-dialog-content>
        @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
        <div class="row">
          <mat-form-field appearance="outline" class="grow">
            <mat-label>Name</mat-label>
            <input matInput formControlName="name" />
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Code</mat-label>
            <input matInput formControlName="code" />
            @if (form.controls.code.invalid) { <mat-error>2–12 letters or digits</mat-error> }
          </mat-form-field>
        </div>
        <div class="row">
          <mat-form-field appearance="outline" class="grow">
            <mat-label>Icon</mat-label>
            <input matInput formControlName="icon" />
            <mat-hint>A Material Symbols name, e.g. restaurant, flight, hotel</mat-hint>
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>GL code</mat-label>
            <input matInput formControlName="glCode" />
          </mat-form-field>
        </div>

        <h3>Policy rules</h3>
        <p class="hint">Leave a limit empty for no limit. Limits over the amount are flagged for approvers; receipt, age and project rules block submission.</p>
        <mat-checkbox formControlName="blocked">Not reimbursable (block this category)</mat-checkbox>
        @if (!form.controls.blocked.value) {
          <div class="grid">
            <mat-form-field appearance="outline"><mat-label>Limit per bill</mat-label><span matTextPrefix>₹&nbsp;</span><input matInput type="number" min="0" formControlName="maxPerItem" /></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Limit per day</mat-label><span matTextPrefix>₹&nbsp;</span><input matInput type="number" min="0" formControlName="maxPerDay" /></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Limit per month</mat-label><span matTextPrefix>₹&nbsp;</span><input matInput type="number" min="0" formControlName="maxPerMonth" /></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Receipt needed above</mat-label><span matTextPrefix>₹&nbsp;</span><input matInput type="number" min="0" formControlName="receiptAbove" /><mat-hint>0 = always</mat-hint></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Claim within (days)</mat-label><input matInput type="number" min="1" formControlName="maxAgeDays" /></mat-form-field>
          </div>
          <mat-checkbox formControlName="requiresProject">Must be charged to a project</mat-checkbox>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button mat-flat-button type="submit" [disabled]="busy()">Save</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    mat-dialog-content { min-width: min(560px, 80vw); }
    .row { display: flex; gap: 12px; }
    .grow { flex: 1; }
    h3 { font: var(--mat-sys-title-small); margin: 12px 0 0; }
    .hint { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); margin: 4px 0 8px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; margin-top: 8px; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class CategoryDialog {
  protected readonly data = inject<Category | null>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<CategoryDialog, boolean>);
  private readonly api = inject(ClaimsApi);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly p = this.data?.policy;
  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [this.data?.name ?? '', [Validators.required, Validators.minLength(2)]],
    code: [this.data?.code ?? '', [Validators.required, Validators.pattern(/^[A-Za-z0-9_-]{2,12}$/)]],
    icon: [this.data?.icon ?? 'receipt', Validators.pattern(/^[a-z0-9_]{1,40}$/)],
    glCode: [this.data?.glCode ?? ''],
    blocked: [this.p?.blocked ?? false],
    requiresProject: [this.p?.requiresProject ?? false],
    maxPerItem: money(),
    maxPerDay: money(),
    maxPerMonth: money(),
    receiptAbove: money(),
    maxAgeDays: new FormControl<number | null>(this.p?.maxAgeDays ?? null, [Validators.min(1), Validators.max(3650)]),
  });

  constructor() {
    const p = this.p;
    this.form.patchValue({
      maxPerItem: paiseToRupees(p?.maxPerItemPaise),
      maxPerDay: paiseToRupees(p?.maxPerDayPaise),
      maxPerMonth: paiseToRupees(p?.maxPerMonthPaise),
      receiptAbove: paiseToRupees(p?.receiptRequiredAbovePaise),
    });
  }

  protected async save() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const body = {
      name: v.name,
      code: v.code,
      icon: v.icon || 'receipt',
      glCode: v.glCode || null,
      policy: {
        blocked: v.blocked,
        requiresProject: !v.blocked && v.requiresProject,
        maxPerItemPaise: v.blocked ? null : rupeesToPaise(v.maxPerItem),
        maxPerDayPaise: v.blocked ? null : rupeesToPaise(v.maxPerDay),
        maxPerMonthPaise: v.blocked ? null : rupeesToPaise(v.maxPerMonth),
        receiptRequiredAbovePaise: v.blocked ? null : rupeesToPaise(v.receiptAbove),
        maxAgeDays: v.blocked ? null : v.maxAgeDays || null,
      },
    };
    this.busy.set(true);
    this.error.set(null);
    try {
      if (this.data) await this.api.updateCategory(this.data.id, body);
      else await this.api.createCategory(body);
      this.ref.close(true);
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  selector: 'app-categories-page',
  imports: [MatTableModule, MatButtonModule, MatIconModule, MatSlideToggleModule, MatProgressBarModule, MatDialogModule, MatSnackBarModule],
  template: `
    <div class="toolbar">
      <span class="muted">Categories employees choose for each bill, and the policy rules checked automatically.</span>
      <span class="spacer"></span>
      <button mat-flat-button (click)="open()"><mat-icon>add</mat-icon> Add category</button>
    </div>
    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    <table mat-table [dataSource]="categories()" class="table">
      <ng-container matColumnDef="name">
        <th mat-header-cell *matHeaderCellDef>Category</th>
        <td mat-cell *matCellDef="let c">
          <span class="cat"><mat-icon aria-hidden="true">{{ c.icon }}</mat-icon> <span class="name">{{ c.name }}</span> <span class="code">{{ c.code }}</span></span>
        </td>
      </ng-container>
      <ng-container matColumnDef="rules">
        <th mat-header-cell *matHeaderCellDef>Rules</th>
        <td mat-cell *matCellDef="let c">
          <div class="rules">
            @for (r of rules(c); track r) { <span class="rule" [class.blocked]="c.policy.blocked">{{ r }}</span> }
          </div>
        </td>
      </ng-container>
      <ng-container matColumnDef="active">
        <th mat-header-cell *matHeaderCellDef>In use</th>
        <td mat-cell *matCellDef="let c">
          <mat-slide-toggle [checked]="c.active" (change)="setActive(c, $event.checked)" [attr.aria-label]="(c.active ? 'Archive ' : 'Restore ') + c.name" />
        </td>
      </ng-container>
      <ng-container matColumnDef="actions">
        <th mat-header-cell *matHeaderCellDef><span class="cdk-visually-hidden">Actions</span></th>
        <td mat-cell *matCellDef="let c" class="actions">
          <button mat-icon-button (click)="open(c)" [attr.aria-label]="'Edit ' + c.name"><mat-icon>edit</mat-icon></button>
        </td>
      </ng-container>
      <tr mat-header-row *matHeaderRowDef="columns"></tr>
      <tr mat-row *matRowDef="let row; columns: columns" [class.inactive]="!row.active"></tr>
    </table>
  `,
  styles: `
    .toolbar { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .spacer { flex: 1; }
    .table { width: 100%; }
    .cat { display: inline-flex; align-items: center; gap: 8px; }
    .cat mat-icon { color: var(--mat-sys-primary); }
    .name { font-weight: 500; }
    .code { font: var(--mat-sys-label-small); color: var(--mat-sys-on-surface-variant); }
    .rules { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 0; }
    .rule { padding: 2px 8px; border-radius: 10px; background: var(--mat-sys-surface-container-high); font: var(--mat-sys-label-medium); }
    .rule.blocked { background: #ffdad6; color: #8c1d18; }
    .inactive { opacity: 0.55; }
    .actions { text-align: right; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class CategoriesPage implements OnInit {
  private readonly api = inject(ClaimsApi);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  protected readonly columns = ['name', 'rules', 'active', 'actions'];
  protected readonly categories = signal<Category[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly rules = (c: Category) => ruleSummary(c.policy);

  ngOnInit() {
    void this.load();
  }

  protected open(category?: Category) {
    this.dialog
      .open<CategoryDialog, Category | null, boolean>(CategoryDialog, { data: category ?? null })
      .afterClosed()
      .subscribe((saved) => saved && this.load());
  }

  protected async setActive(c: Category, active: boolean) {
    try {
      await this.api.updateCategory(c.id, { active });
      this.snack.open(active ? `${c.name} is available again` : `${c.name} archived: employees can no longer choose it`, undefined, { duration: 3500 });
      await this.load();
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  private async load() {
    this.loading.set(true);
    try {
      this.categories.set((await this.api.categories(true)).items);
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
