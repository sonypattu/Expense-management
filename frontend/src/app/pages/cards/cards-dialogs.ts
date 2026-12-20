import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatRadioModule } from '@angular/material/radio';
import { MatChipsModule } from '@angular/material/chips';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { CardsApi, shortDate, type CardImport, type CardTxn, type ImportPreview, type MatchCandidate } from '../../core/cards.api';
import { OrgApi } from '../../core/org.api';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';
import { saveBlob } from '../../core/finance.api';
import type { UserRow } from '../../core/models';

const FIELD_LABELS: Record<string, string> = { date: 'Date', card: 'Card', merchant: 'Merchant', amount: 'Amount', debit: 'Debit', credit: 'Credit', type: 'Dr/Cr', reference: 'Reference' };

// ---------------------------------------------------------------- import

@Component({
  selector: 'app-import-dialog',
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatChipsModule, MatProgressBarModule],
  template: `
    <h2 mat-dialog-title>{{ result() ? 'Statement imported' : 'Import a card statement' }}</h2>
    <mat-dialog-content>
      @if (busy()) { <mat-progress-bar mode="indeterminate" /> }
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

      @if (result(); as r) {
        <div class="result">
          <mat-icon class="ok" aria-hidden="true">check_circle</mat-icon>
          <div>
            <p><strong>{{ r.importedCount }} new {{ r.importedCount === 1 ? 'charge' : 'charges' }}</strong> ({{ money(r.totalPaise) }}) from {{ r.fileName }}.</p>
            <ul>
              <li><strong>{{ r.autoMatchedCount }}</strong> matched automatically to submitted claims.</li>
              <li><strong>{{ r.importedCount - r.autoMatchedCount }}</strong> still need a claim. Cardholders have been notified.</li>
              @if (r.duplicateCount) { <li>{{ r.duplicateCount }} were already imported and were left out.</li> }
              @if (r.skippedCount) { <li>{{ r.skippedCount }} credits, refunds or payments were skipped.</li> }
              @if (r.errorCount) { <li class="warn">{{ r.errorCount }} rows could not be read (see Statements).</li> }
            </ul>
            @if (r.unknownCards?.length) {
              <p class="warn"><mat-icon aria-hidden="true">help</mat-icon> Cards not assigned to anyone: {{ cardsList(r.unknownCards!) }}. Assign them from the Company cards page.</p>
            }
          </div>
        </div>
      } @else if (preview(); as p) {
        <p class="file"><mat-icon aria-hidden="true">description</mat-icon> {{ file()!.name }} <button mat-button (click)="reset()">Choose another file</button></p>
        <div class="stats">
          <div><span class="n">{{ p.newCount }}</span><span class="l">new charges</span></div>
          <div><span class="n">{{ money(p.totalPaise) }}</span><span class="l">total</span></div>
          <div><span class="n">{{ p.duplicateCount }}</span><span class="l">already imported</span></div>
          <div><span class="n">{{ p.skipped.length }}</span><span class="l">credits skipped</span></div>
          <div [class.warn]="p.errorCount"><span class="n">{{ p.errorCount }}</span><span class="l">rows with problems</span></div>
        </div>
        @if (p.firstDate) { <p class="muted">Charges from {{ date(p.firstDate) }} to {{ date(p.lastDate!) }}</p> }
        <p class="muted cols">Columns found:
          @for (c of columnList(p); track c.field) { <span class="col"><strong>{{ c.label }}</strong> ← “{{ c.header }}”</span> }
          @if (p.statementCard) { <span class="col"><strong>Card</strong> ← ending {{ p.statementCard }} (from the top of the statement)</span> }
        </p>
        @if (p.unknownCards.length) {
          <p class="note warn"><mat-icon aria-hidden="true">help</mat-icon> {{ cardsList(p.unknownCards) }} {{ p.unknownCards.length === 1 ? 'is' : 'are' }} not assigned to anyone. The charges are imported anyway; assign the card afterwards to match them.</p>
        }
        @if (p.fullCardNumbersSeen) {
          <p class="note"><mat-icon aria-hidden="true">shield</mat-icon> The file has full card numbers. Only the last 4 digits are kept, and the file itself is not stored.</p>
        }
        @if (p.errors.length) {
          <details>
            <summary>Rows that could not be read ({{ p.errorCount }})</summary>
            <ul class="problems">@for (e of p.errors.slice(0, 10); track e.row) { <li>Line {{ e.row }}: {{ e.message }}</li> }</ul>
          </details>
        }
        @if (p.sample.length) {
          <table class="sample">
            <caption class="cdk-visually-hidden">First charges in the file</caption>
            <thead><tr><th scope="col">Date</th><th scope="col">Card</th><th scope="col">Merchant</th><th scope="col" class="num">Amount</th></tr></thead>
            <tbody>
              @for (s of p.sample; track s.row) {
                <tr><td>{{ date(s.date) }}</td><td>•• {{ s.cardLast4 }} <span class="muted">{{ s.holderName ?? 'not assigned' }}</span></td><td>{{ s.merchant }}</td><td class="num">{{ money(s.amountPaise) }}</td></tr>
              }
            </tbody>
          </table>
          @if (p.newCount > p.sample.length) { <p class="muted small">…and {{ p.newCount - p.sample.length }} more</p> }
        }
      } @else {
        <label class="drop" [class.over]="over()" (dragover)="$event.preventDefault(); over.set(true)" (dragleave)="over.set(false)" (drop)="onDrop($event)">
          <input type="file" accept=".csv,text/csv" (change)="onPick($event)" />
          <mat-icon aria-hidden="true">upload_file</mat-icon>
          <strong>Choose the statement CSV</strong>
          <span class="muted">or drop it here · up to 2 MB</span>
        </label>
        <p class="muted small">Export the statement from your bank's corporate card portal as CSV (from Excel: File → Save As → CSV).
          The importer finds the date, card number, merchant and amount columns by their names, and understands Indian date formats and Dr/Cr amounts.
          Only the last 4 digits of card numbers are kept.</p>
        <button mat-button (click)="downloadSample()"><mat-icon>download</mat-icon> Download a sample statement to try</button>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (result()) {
        <button mat-flat-button [mat-dialog-close]="result()">Done</button>
      } @else {
        <button mat-button mat-dialog-close>Cancel</button>
        @if (preview(); as p) {
          <button mat-flat-button (click)="import()" [disabled]="busy() || !p.newCount">Import {{ p.newCount }} {{ p.newCount === 1 ? 'charge' : 'charges' }}</button>
        }
      }
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content { width: min(720px, 86vw); }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
    .drop { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 32px; border: 2px dashed var(--mat-sys-outline-variant); border-radius: 16px; cursor: pointer; text-align: center; margin-bottom: 12px; }
    .drop.over, .drop:hover { border-color: var(--mat-sys-primary); background: var(--mat-sys-surface-container-low); }
    .drop:focus-within { outline: 2px solid var(--mat-sys-primary); outline-offset: 2px; }
    .drop input { position: absolute; width: 1px; height: 1px; opacity: 0; }
    .drop mat-icon { font-size: 40px; width: 40px; height: 40px; color: var(--mat-sys-primary); }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .small { font: var(--mat-sys-body-small); }
    .file { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
    .stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin: 8px 0; }
    .stats > div { background: var(--mat-sys-surface-container-low); border-radius: 12px; padding: 8px 12px; display: flex; flex-direction: column; }
    .n { font: var(--mat-sys-title-medium); }
    .l { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .stats .warn .n { color: #8a5300; }
    .cols { display: flex; flex-wrap: wrap; gap: 4px 12px; font: var(--mat-sys-body-small); }
    .note { display: flex; gap: 8px; align-items: flex-start; font: var(--mat-sys-body-small); background: var(--mat-sys-surface-container-low); padding: 8px 12px; border-radius: 8px; }
    .note mat-icon, .warn mat-icon { font-size: 18px; width: 18px; height: 18px; flex: none; }
    .warn { color: #8a5300; }
    p.warn { display: flex; gap: 6px; align-items: flex-start; }
    details { margin: 8px 0; font: var(--mat-sys-body-small); }
    .problems { margin: 4px 0; padding-left: 20px; }
    .sample { width: 100%; border-collapse: collapse; font: var(--mat-sys-body-small); margin-top: 8px; }
    .sample th, .sample td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--mat-sys-outline-variant); }
    .sample th { color: var(--mat-sys-on-surface-variant); font-weight: 500; }
    .num { text-align: right !important; white-space: nowrap; }
    .result { display: flex; gap: 12px; }
    .result .ok { color: #1b6b3a; font-size: 32px; width: 32px; height: 32px; }
    .result ul { padding-left: 20px; margin: 4px 0 8px; }
    @media (max-width: 640px) { .stats { grid-template-columns: repeat(2, 1fr); } }
  `,
})
export class ImportDialog {
  private readonly api = inject(CardsApi);
  protected readonly file = signal<File | null>(null);
  protected readonly preview = signal<ImportPreview | null>(null);
  protected readonly result = signal<CardImport | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly over = signal(false);
  protected readonly money = formatInr;
  protected readonly date = shortDate;

  protected cardsList(cards: string[]) {
    return cards.map((c) => `card ending ${c}`).join(', ').replace(/^c/, 'C');
  }
  protected columnList(p: ImportPreview) {
    return Object.entries(p.columns).map(([field, header]) => ({ field, label: FIELD_LABELS[field] ?? field, header }));
  }

  protected onPick(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void this.choose(f);
  }
  protected onDrop(e: DragEvent) {
    e.preventDefault();
    this.over.set(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) void this.choose(f);
  }
  protected reset() {
    this.file.set(null);
    this.preview.set(null);
    this.error.set(null);
  }

  private async choose(f: File) {
    this.error.set(null);
    if (f.size > 2 * 1024 * 1024) {
      this.error.set('Statements can be up to 2 MB. Split a longer statement into months.');
      return;
    }
    this.file.set(f);
    this.busy.set(true);
    try {
      this.preview.set(await this.api.preview(f));
    } catch (err) {
      this.file.set(null);
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }

  protected async import() {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.result.set(await this.api.import(this.file()!));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }

  protected async downloadSample() {
    try {
      saveBlob(await this.api.sample(), 'sample-card-statement.csv');
    } catch (err) {
      this.error.set(toApiError(err).message);
    }
  }
}

// ---------------------------------------------------------------- match

@Component({
  selector: 'app-match-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatIconModule, MatRadioModule, MatProgressBarModule],
  template: `
    <h2 mat-dialog-title>Match this charge to a bill</h2>
    <mat-dialog-content>
      <div class="charge">
        <mat-icon aria-hidden="true">credit_card</mat-icon>
        <div>
          <div class="strong">{{ txn.merchant }}</div>
          <div class="muted">{{ date(txn.date) }} · card ending {{ txn.cardLast4 }} · {{ txn.holder?.name }}</div>
        </div>
        <div class="amount">{{ money(txn.amountPaise) }}</div>
      </div>
      @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
      @if (!loading()) {
        @if (matchable().length) {
          <p class="muted">Card bills on {{ firstName() }}'s submitted claims within 10 days and 10% of the amount, closest first:</p>
          <mat-radio-group [(ngModel)]="picked" aria-label="Bill to match" class="options">
            @for (c of matchable(); track c.itemId) {
              <mat-radio-button [value]="c.itemId" class="option">
                <span class="opt">
                  <span><span class="strong">{{ c.merchant }}</span> <span class="muted">· {{ c.claimNumber }} {{ c.claimTitle }}</span></span>
                  <span class="muted small">{{ date(c.date) }} · {{ fit(c) }}</span>
                </span>
                <span class="amount">{{ money(c.amountPaise) }}</span>
              </mat-radio-button>
            }
          </mat-radio-group>
        } @else {
          <p class="empty">No card bills on {{ firstName() }}'s submitted claims look like this charge. They may not have claimed it yet; you can send a reminder.</p>
        }
        @if (drafts().length) {
          <p class="muted small draft-note"><mat-icon aria-hidden="true">info</mat-icon> On draft or returned claims (can be matched once submitted):
            @for (d of drafts(); track d.itemId; let last = $last) { {{ d.claimNumber }} {{ d.merchant }} {{ money(d.amountPaise) }}@if (!last) {,} }
          </p>
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button (click)="match()" [disabled]="!picked || busy()">Match</button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content { width: min(640px, 86vw); }
    .charge { display: flex; gap: 12px; align-items: center; padding: 12px; border-radius: 12px; background: var(--mat-sys-surface-container-low); margin-bottom: 12px; }
    .charge > div:nth-child(2) { flex: 1; }
    .strong { font-weight: 500; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .small { font: var(--mat-sys-body-small); }
    .amount { font: var(--mat-sys-title-small); white-space: nowrap; }
    .options { display: flex; flex-direction: column; gap: 4px; }
    .option { border: 1px solid var(--mat-sys-outline-variant); border-radius: 12px; padding: 4px 8px; }
    .option ::ng-deep label { display: flex; width: 100%; align-items: center; gap: 12px; }
    .opt { display: flex; flex-direction: column; flex: 1; }
    .empty { padding: 16px 0; color: var(--mat-sys-on-surface-variant); }
    .draft-note { display: flex; gap: 6px; align-items: flex-start; }
    .draft-note mat-icon { font-size: 16px; width: 16px; height: 16px; flex: none; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class MatchDialog implements OnInit {
  protected readonly txn = inject<CardTxn>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<MatchDialog, CardTxn>);
  private readonly api = inject(CardsApi);
  protected readonly matchable = signal<MatchCandidate[]>([]);
  protected readonly drafts = signal<MatchCandidate[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected picked: string | null = null;
  protected readonly money = formatInr;
  protected readonly date = shortDate;
  protected readonly firstName = computed(() => this.txn.holder?.name.split(' ')[0] ?? 'the cardholder');

  async ngOnInit() {
    try {
      const res = await this.api.candidates(this.txn.id);
      this.matchable.set(res.matchable);
      this.drafts.set(res.drafts);
      if (res.matchable[0]?.exactAmount) this.picked = res.matchable[0].itemId;
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected fit(c: MatchCandidate) {
    const diff = c.amountPaise - this.txn.amountPaise;
    const amount = diff === 0 ? 'same amount' : `${formatInr(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the charge`;
    const days = c.dayDiff === 0 ? 'same day' : `${c.dayDiff} ${c.dayDiff === 1 ? 'day' : 'days'} apart`;
    return `${amount}, ${days}`;
  }

  protected async match() {
    const c = this.matchable().find((m) => m.itemId === this.picked);
    if (!c) return;
    this.busy.set(true);
    try {
      this.ref.close(await this.api.match(this.txn.id, c.claimId, c.itemId));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}

// ---------------------------------------------------------------- ignore

const IGNORE_REASONS = ['Personal expense, recovered from salary', 'Refunded by the merchant', 'Bank fee or interest, booked directly', 'Duplicate charge reversed by the bank'];

@Component({
  selector: 'app-ignore-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatChipsModule],
  template: `
    <h2 mat-dialog-title>Ignore this charge?</h2>
    <mat-dialog-content>
      <p>{{ txn.merchant }} · {{ money(txn.amountPaise) }} on {{ date(txn.date) }}. Ignored charges need no claim and are not counted as missing. You can restore it later.</p>
      <mat-chip-set aria-label="Common reasons">
        @for (r of reasons; track r) { <mat-chip (click)="reason = r">{{ r }}</mat-chip> }
      </mat-chip-set>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Reason</mat-label>
        <textarea matInput rows="2" [(ngModel)]="reason" maxlength="200"></textarea>
      </mat-form-field>
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button (click)="save()" [disabled]="reason.trim().length < 3 || busy()">Ignore charge</button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content { width: min(520px, 86vw); }
    .full { width: 100%; margin-top: 12px; }
    mat-chip { cursor: pointer; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class IgnoreDialog {
  protected readonly txn = inject<CardTxn>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<IgnoreDialog, CardTxn>);
  private readonly api = inject(CardsApi);
  protected readonly reasons = IGNORE_REASONS;
  protected reason = '';
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;
  protected readonly date = shortDate;

  protected async save() {
    this.busy.set(true);
    try {
      this.ref.close(await this.api.ignore(this.txn.id, this.reason.trim()));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}

// ---------------------------------------------------------------- assign card

@Component({
  selector: 'app-assign-card-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatSelectModule],
  template: `
    <h2 mat-dialog-title>Who has the card ending {{ data.cardLast4 }}?</h2>
    <mat-dialog-content>
      <p>{{ data.count }} {{ data.count === 1 ? 'charge' : 'charges' }} ({{ money(data.totalPaise) }}) on this card. They will be assigned to the person you choose and matched to their claims.</p>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Cardholder</mat-label>
        <mat-select [(ngModel)]="userId">
          @for (u of users(); track u._id) { <mat-option [value]="u._id">{{ u.name }}@if (u.cardLast4s?.length) { · has {{ u.cardLast4s!.join(', ') }} } </mat-option> }
        </mat-select>
      </mat-form-field>
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button (click)="save()" [disabled]="!userId || busy()">Assign card</button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content { width: min(480px, 86vw); }
    .full { width: 100%; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class AssignCardDialog implements OnInit {
  protected readonly data = inject<{ cardLast4: string; count: number; totalPaise: number }>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<AssignCardDialog, { assigned: number; matched: number; holderName: string }>);
  private readonly api = inject(CardsApi);
  private readonly org = inject(OrgApi);
  protected readonly users = signal<UserRow[]>([]);
  protected userId: string | null = null;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;

  async ngOnInit() {
    try {
      this.users.set((await this.org.listUsers({ status: 'active' })).items.sort((a, b) => a.name.localeCompare(b.name)));
    } catch (err) {
      this.error.set(toApiError(err).message);
    }
  }

  protected async save() {
    this.busy.set(true);
    try {
      this.ref.close(await this.api.assignCard(this.data.cardLast4, this.userId!));
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}
