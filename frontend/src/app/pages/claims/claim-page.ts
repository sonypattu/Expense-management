import { Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormArray, FormControl, FormGroup, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { debounceTime } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatCardModule } from '@angular/material/card';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDividerModule } from '@angular/material/divider';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { AuthService } from '../../core/auth.service';
import { ClaimsApi, type Category, type ClaimDetail, type ClaimInput, type ClaimItem, type Receipt, type Violation } from '../../core/claims.api';
import { toApiError } from '../../core/api-error';
import { formatInr, paiseToRupees, rupeesToPaise } from '../../core/money';
import { ClaimStatusPill, STATUS_LABELS } from './claim-status';
import { ReceiptThumb } from './receipt-thumb';

type ItemForm = FormGroup<{
  id: FormControl<string | null>;
  categoryId: FormControl<string>;
  expenseDate: FormControl<string>;
  amount: FormControl<number | null>;
  merchant: FormControl<string>;
  description: FormControl<string>;
  justification: FormControl<string>;
  paymentMode: FormControl<PaymentMode>;
  receipts: FormControl<Receipt[]>;
}>;
type PaymentMode = 'personal' | 'corporate_card';
type CardLink = ClaimItem['card'];

/** Today's date in India, as YYYY-MM-DD. */
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dateOnly = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const EVENT_LABELS: Record<string, string> = {
  created: 'Created the claim',
  updated: 'Edited the claim',
  submitted: 'Submitted for approval',
  approved: 'Approved',
  rejected: 'Rejected',
  returned: 'Returned for changes',
  cancelled: 'Withdrew the claim',
  reimbursed: 'Marked as reimbursed',
  card_matched: 'Matched to a company card charge',
  card_unmatched: 'Unlinked from a company card charge',
};

@Component({
  selector: 'app-claim-page',
  imports: [
    DatePipe, ReactiveFormsModule, RouterLink, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule,
    MatSelectModule, MatCardModule, MatProgressBarModule, MatSnackBarModule, MatTooltipModule, MatDividerModule, MatButtonToggleModule,
    ClaimStatusPill, ReceiptThumb,
  ],
  templateUrl: './claim-page.html',
  styleUrl: './claim-page.scss',
})
export class ClaimPage implements OnInit {
  /** Route param; undefined for /claims/new. */
  readonly id = input<string>();
  /** Query params from "My card charges": start a new claim with this company card charge filled in. */
  readonly cardDate = input<string>();
  readonly cardAmount = input<string>();
  readonly cardMerchant = input<string>();

  private readonly api = inject(ClaimsApi);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly me = inject(AuthService).user;

  protected readonly claim = signal<ClaimDetail | null>(null);
  protected readonly categories = signal<Category[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly violations = signal<Violation[][]>([]);
  protected readonly uploading = signal<Set<number>>(new Set());
  protected readonly decisionComment = signal('');
  protected readonly decisionError = signal<string | null>(null);
  protected readonly money = formatInr;
  protected readonly statusLabels = STATUS_LABELS;

  protected readonly form = this.fb.group({
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    purpose: ['', Validators.maxLength(500)],
    projectCode: ['', Validators.pattern(/^[A-Za-z0-9-]{2,20}$/)],
    items: this.fb.array<ItemForm>([]),
  });

  protected readonly editable = computed(() => {
    const c = this.claim();
    if (!c) return true; // new claim
    return (c.status === 'DRAFT' || c.status === 'RETURNED') && c.employee.id === this.me()?.id;
  });
  protected readonly isOwner = computed(() => !this.claim() || this.claim()!.employee.id === this.me()?.id);
  /** Show the "paid with" choice to cardholders, and on any bill already marked as a card bill. */
  protected readonly hasCard = computed(() => (this.me()?.cardLast4s?.length ?? 0) > 0);
  private readonly formTotal = signal(0);
  private readonly formCard = signal(0);
  protected readonly total = computed(() => (this.editable() ? this.formTotal() : (this.claim()?.totalPaise ?? 0)));
  protected readonly cardTotal = computed(() => (this.editable() ? this.formCard() : (this.claim()?.cardPaise ?? 0)));
  /** Card links of the saved bills, by bill id (a returned claim can still be linked). */
  private readonly cardLinks = computed(() => new Map((this.claim()?.items ?? []).map((i) => [i.id, i.card])));
  protected readonly hardCount = computed(() => this.violations().flat().filter((v) => v.severity === 'hard').length);
  protected readonly softCount = computed(() => this.violations().flat().filter((v) => v.severity === 'soft').length);
  protected readonly returnComment = computed(() => {
    const c = this.claim();
    if (c?.status !== 'RETURNED') return null;
    return [...c.approvals].reverse().find((a) => a.decision === 'returned') ?? null;
  });

  get items(): FormArray<ItemForm> {
    return this.form.controls.items;
  }

  async ngOnInit() {
    this.form.valueChanges.pipe(debounceTime(400), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.checkPolicy());
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.updateTotals());
    try {
      const [cats, claim] = await Promise.all([this.api.categories(), this.id() ? this.api.get(this.id()!) : Promise.resolve(null)]);
      this.categories.set(cats.items);
      if (claim) {
        this.applyClaim(claim);
        // rules or limits may have changed since the draft was saved: refresh the warnings now
        if (this.editable()) void this.checkPolicy();
      } else if (this.cardAmount() && this.cardDate()) this.addCardCharge();
      else this.addItem();
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }

  // ---------- editing ----------

  protected addItem(prefill?: Partial<{ categoryId: string; expenseDate: string }>) {
    const last = this.items.at(this.items.length - 1)?.getRawValue();
    this.items.push(
      this.itemGroup({
        id: null,
        categoryId: prefill?.categoryId ?? '',
        expenseDate: prefill?.expenseDate ?? last?.expenseDate ?? todayIst(),
        amount: null,
        merchant: '',
        description: '',
        justification: '',
        paymentMode: last?.paymentMode ?? 'personal',
        receipts: [],
      }),
    );
  }

  /** First bill prefilled from a company card charge. */
  private addCardCharge() {
    const amountPaise = Number(this.cardAmount());
    const merchant = (this.cardMerchant() ?? '').slice(0, 100);
    this.items.push(
      this.itemGroup({
        id: null,
        categoryId: '',
        expenseDate: /^\d{4}-\d{2}-\d{2}$/.test(this.cardDate()!) ? this.cardDate()! : todayIst(),
        amount: Number.isFinite(amountPaise) && amountPaise > 0 ? paiseToRupees(amountPaise) : null,
        merchant,
        description: '',
        justification: '',
        paymentMode: 'corporate_card',
        receipts: [],
      }),
    );
    if (merchant) this.form.controls.title.setValue(merchant);
    this.updateTotals();
  }

  protected cardLink(i: number): CardLink {
    const id = this.items.at(i).controls.id.value;
    return id ? (this.cardLinks().get(id) ?? null) : null;
  }

  protected removeItem(i: number) {
    this.items.removeAt(i);
    this.violations.update((v) => v.filter((_, idx) => idx !== i));
  }

  protected category(id: string) {
    return this.categories().find((c) => c.id === id);
  }

  protected limitHint(categoryId: string): string {
    const p = this.category(categoryId)?.policy;
    if (!p) return '';
    const parts: string[] = [];
    if (p.maxPerItemPaise != null) parts.push(`up to ${formatInr(p.maxPerItemPaise)} per bill`);
    if (p.maxPerDayPaise != null) parts.push(`${formatInr(p.maxPerDayPaise)} per day`);
    if (p.maxPerMonthPaise != null) parts.push(`${formatInr(p.maxPerMonthPaise)} per month`);
    if (p.blocked) return 'not reimbursable';
    if (p.receiptRequiredAbovePaise === 0) parts.push('receipt always needed');
    else if (p.receiptRequiredAbovePaise != null) parts.push(`receipt above ${formatInr(p.receiptRequiredAbovePaise)}`);
    return parts.join(' · ');
  }

  protected itemViolations(i: number): Violation[] {
    return this.violations()[i] ?? [];
  }
  protected hasSoft(i: number) {
    return this.itemViolations(i).some((v) => v.severity === 'soft');
  }

  protected async onFiles(i: number, event: Event) {
    const inputEl = event.target as HTMLInputElement;
    const files = Array.from(inputEl.files ?? []);
    inputEl.value = '';
    const control = this.items.at(i).controls.receipts;
    for (const file of files) {
      if (control.value.length >= 5) {
        this.snack.open('Up to 5 receipts per bill', 'OK', { duration: 4000 });
        break;
      }
      if (file.size > 5 * 1024 * 1024) {
        this.snack.open(`${file.name} is over 5 MB. Try a smaller photo or a PDF.`, 'OK', { duration: 6000 });
        continue;
      }
      this.uploading.update((s) => new Set(s).add(i));
      try {
        const receipt = await this.api.uploadReceipt(file);
        control.setValue([...control.value, receipt]);
        if (receipt.duplicateOf) {
          const d = receipt.duplicateOf;
          this.snack.open(
            `This receipt was already uploaded${d.uploadedBy ? ' by ' + d.uploadedBy : ''}${d.claimNumber ? ' for claim ' + d.claimNumber : ''}. Make sure it isn't claimed twice.`,
            'OK',
            { duration: 10000 },
          );
        }
      } catch (err) {
        this.snack.open(toApiError(err).message, 'OK', { duration: 6000 });
      } finally {
        this.uploading.update((s) => {
          const n = new Set(s);
          n.delete(i);
          return n;
        });
      }
    }
  }

  protected removeReceipt(i: number, receiptId: string) {
    const control = this.items.at(i).controls.receipts;
    control.setValue(control.value.filter((r) => r.id !== receiptId));
  }

  protected fieldError(path: string): string | undefined {
    return this.fieldErrors()[path];
  }

  protected async saveDraft() {
    const saved = await this.save();
    if (saved) this.snack.open('Draft saved', undefined, { duration: 2500 });
  }

  protected async submit() {
    const saved = await this.save();
    if (!saved) return;
    this.busy.set(true);
    try {
      const claim = await this.api.submit(saved.id);
      this.applyClaim(claim);
      this.snack.open(`Submitted. ${claim.currentApprover ? claim.currentApprover.name + ' will review it.' : ''}`, undefined, { duration: 5000 });
    } catch (err) {
      this.showError(err);
      // reload to show the server's latest policy results
      this.applyClaim(await this.api.get(saved.id));
    } finally {
      this.busy.set(false);
    }
  }

  protected async deleteDraft() {
    const c = this.claim();
    if (!c || !confirm('Delete this draft? This cannot be undone.')) return;
    this.busy.set(true);
    try {
      await this.api.delete(c.id);
      this.snack.open('Draft deleted', undefined, { duration: 2500 });
      await this.router.navigateByUrl('/claims');
    } catch (err) {
      this.showError(err);
    } finally {
      this.busy.set(false);
    }
  }

  protected async withdraw() {
    const c = this.claim();
    if (!c) return;
    const comment = prompt('Withdraw this claim? You can add a short reason (optional):');
    if (comment === null) return;
    this.busy.set(true);
    try {
      this.applyClaim(await this.api.cancel(c.id, comment));
      this.snack.open('Claim withdrawn', undefined, { duration: 3000 });
    } catch (err) {
      this.showError(err);
    } finally {
      this.busy.set(false);
    }
  }

  /** Approver decision from the claim view. */
  protected async decide(decision: 'approve' | 'return' | 'reject') {
    const c = this.claim();
    if (!c) return;
    const comment = this.decisionComment().trim();
    if (decision !== 'approve' && !comment) {
      this.decisionError.set(decision === 'return' ? 'Say what the employee needs to change.' : 'Give a reason for rejecting.');
      return;
    }
    if (decision === 'reject' && !confirm(`Reject ${c.number}? The employee cannot resubmit a rejected claim.`)) return;
    this.busy.set(true);
    this.decisionError.set(null);
    try {
      const updated = await this.api.decide(c.id, decision, comment);
      const verb = { approve: 'Approved', return: 'Returned', reject: 'Rejected' }[decision];
      this.snack.open(`${verb} ${updated.number}. ${updated.employee.name} has been notified.`, undefined, { duration: 4000 });
      await this.router.navigateByUrl('/approvals');
    } catch (err) {
      this.decisionError.set(toApiError(err).message);
      this.applyClaim(await this.api.get(c.id));
    } finally {
      this.busy.set(false);
    }
  }

  protected eventLabel(type: string) {
    return EVENT_LABELS[type] ?? type;
  }

  // ---------- internals ----------

  private itemGroup(v: { id: string | null; categoryId: string; expenseDate: string; amount: number | null; merchant: string; description: string; justification: string; paymentMode: PaymentMode; receipts: Receipt[] }): ItemForm {
    return this.fb.group({
      id: new FormControl<string | null>(v.id),
      categoryId: this.fb.control(v.categoryId, Validators.required),
      expenseDate: this.fb.control(v.expenseDate, Validators.required),
      amount: new FormControl<number | null>(v.amount, [Validators.required, Validators.min(0.01), Validators.max(10_000_000)]),
      merchant: this.fb.control(v.merchant, [Validators.required, Validators.maxLength(100)]),
      description: this.fb.control(v.description, Validators.maxLength(300)),
      justification: this.fb.control(v.justification, Validators.maxLength(500)),
      paymentMode: this.fb.control<PaymentMode>(v.paymentMode),
      receipts: this.fb.control<Receipt[]>(v.receipts),
    });
  }

  private applyClaim(c: ClaimDetail) {
    this.claim.set(c);
    this.fieldErrors.set({});
    this.violations.set(c.items.map((i) => i.violations));
    // keep categories that were archived after being used on this claim selectable
    const known = new Set(this.categories().map((x) => x.id));
    const missing = c.items.filter((i) => !known.has(i.categoryId));
    if (missing.length) {
      this.categories.update((cs) => [
        ...cs,
        ...missing.map((i) => ({ id: i.categoryId, name: `${i.categoryName} (archived)`, code: '', icon: i.categoryIcon, glCode: null, active: false, policy: { maxPerItemPaise: null, maxPerDayPaise: null, maxPerMonthPaise: null, receiptRequiredAbovePaise: null, blocked: false, maxAgeDays: null, requiresProject: false } })),
      ]);
    }
    this.form.controls.title.setValue(c.title, { emitEvent: false });
    this.form.controls.purpose.setValue(c.purpose, { emitEvent: false });
    this.form.controls.projectCode.setValue(c.projectCode, { emitEvent: false });
    this.items.clear({ emitEvent: false });
    for (const i of c.items) {
      this.items.push(
        this.itemGroup({
          id: i.id,
          categoryId: i.categoryId,
          expenseDate: dateOnly(i.expenseDate),
          amount: paiseToRupees(i.amountPaise),
          merchant: i.merchant,
          description: i.description,
          justification: i.justification,
          paymentMode: i.paymentMode,
          receipts: i.receipts,
        }),
        { emitEvent: false },
      );
    }
    this.updateTotals();
    if (this.editable()) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });
  }

  private updateTotals() {
    const items = this.items.getRawValue();
    this.formTotal.set(items.reduce((s, i) => s + (rupeesToPaise(i.amount) ?? 0), 0));
    this.formCard.set(items.reduce((s, i) => s + (i.paymentMode === 'corporate_card' ? (rupeesToPaise(i.amount) ?? 0) : 0), 0));
  }

  private toInput(): ClaimInput {
    const v = this.form.getRawValue();
    return {
      title: v.title.trim(),
      purpose: v.purpose.trim(),
      projectCode: v.projectCode.trim().toUpperCase(),
      items: v.items.map((i) => ({
        ...(i.id ? { _id: i.id } : {}),
        categoryId: i.categoryId,
        merchant: i.merchant.trim(),
        description: i.description.trim(),
        expenseDate: i.expenseDate,
        amountPaise: rupeesToPaise(i.amount) ?? 0,
        paymentMode: i.paymentMode,
        receiptIds: i.receipts.map((r) => r.id),
        justification: i.justification.trim(),
      })),
    };
  }

  private async checkPolicy() {
    if (!this.editable()) return;
    const v = this.form.getRawValue();
    try {
      const res = await this.api.policyCheck(
        v.items.map((i) => ({ categoryId: i.categoryId || null, expenseDate: i.expenseDate || null, amountPaise: rupeesToPaise(i.amount), receiptCount: i.receipts.length })),
        v.projectCode,
        this.claim()?.id,
      );
      this.violations.set(res.items);
    } catch {
      /* live feedback only; the server checks again on submit */
    }
  }

  /** Creates or updates the draft; returns the saved claim or null on validation problems. */
  private async save(): Promise<ClaimDetail | null> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.error.set('Some fields need attention (highlighted below).');
      return null;
    }
    this.busy.set(true);
    this.error.set(null);
    this.fieldErrors.set({});
    try {
      const current = this.claim();
      const saved = current ? await this.api.update(current.id, this.toInput()) : await this.api.create(this.toInput());
      this.applyClaim(saved);
      if (!current) await this.router.navigate(['/claims', saved.id], { replaceUrl: true });
      return saved;
    } catch (err) {
      this.showError(err);
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  private showError(err: unknown) {
    const e = toApiError(err);
    this.error.set(e.message);
    this.fieldErrors.set(e.fields);
  }
}
