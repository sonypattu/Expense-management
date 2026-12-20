import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTableModule } from '@angular/material/table';
import { MatCardModule } from '@angular/material/card';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatPaginatorModule, type PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { CardsApi, shortDate, type CardImport, type CardSummary, type CardTxn, type CardTxnStatus } from '../../core/cards.api';
import { saveBlob } from '../../core/finance.api';
import { toApiError } from '../../core/api-error';
import { formatInr } from '../../core/money';
import { STATUS_LABELS } from '../claims/claim-status';
import { AssignCardDialog, IgnoreDialog, ImportDialog, MatchDialog } from './cards-dialogs';

const TABS: { status: CardTxnStatus | 'imports'; label: string }[] = [
  { status: 'unmatched', label: 'Needs a claim' },
  { status: 'matched', label: 'Matched' },
  { status: 'ignored', label: 'Ignored' },
  { status: 'imports', label: 'Statements' },
];
const OVERDUE_DAYS = 14;

@Component({
  selector: 'app-cards-page',
  imports: [
    DatePipe, FormsModule, RouterLink, MatButtonModule, MatIconModule, MatMenuModule, MatTabsModule, MatTableModule, MatCardModule,
    MatSelectModule, MatFormFieldModule, MatInputModule, MatPaginatorModule, MatProgressBarModule, MatTooltipModule, MatDialogModule, MatSnackBarModule,
  ],
  template: `
    <div class="header">
      <div>
        <h1>Company cards</h1>
        <p class="sub">Import the corporate card statement and every charge is matched to the bill on the cardholder's claim. Charges without a claim are listed here until someone claims them.</p>
      </div>
      <div class="actions">
        <button mat-stroked-button [matMenuTriggerFor]="more" aria-label="More actions"><mat-icon>more_horiz</mat-icon> More</button>
        <mat-menu #more="matMenu">
          <button mat-menu-item (click)="downloadSample()"><mat-icon>download</mat-icon> Download a sample statement</button>
          <button mat-menu-item (click)="rematch()"><mat-icon>sync</mat-icon> Match again</button>
          <button mat-menu-item (click)="remind()"><mat-icon>notifications_active</mat-icon> Remind everyone with open charges</button>
        </mat-menu>
        <button mat-flat-button (click)="openImport()"><mat-icon>upload_file</mat-icon> Import statement</button>
      </div>
    </div>

    @if (summary(); as s) {
      <div class="tiles">
        <mat-card appearance="outlined" class="tile" [class.attention]="s.unmatched.count">
          <span class="label">Need a claim</span>
          <span class="value">{{ s.unmatched.count }} <span class="small">· {{ money(s.unmatched.totalPaise) }}</span></span>
          <span class="foot">@if (s.overdueCount) { <mat-icon aria-hidden="true">schedule</mat-icon> {{ s.overdueCount }} older than {{ overdueDays }} days } @else { None overdue }</span>
        </mat-card>
        <mat-card appearance="outlined" class="tile">
          <span class="label">Matched to claims</span>
          <span class="value">{{ s.matched.count }} <span class="small">· {{ money(s.matched.totalPaise) }}</span></span>
          <span class="foot">{{ matchedShare() }}% of charges</span>
        </mat-card>
        <mat-card appearance="outlined" class="tile">
          <span class="label">Ignored</span>
          <span class="value">{{ s.ignored.count }} <span class="small">· {{ money(s.ignored.totalPaise) }}</span></span>
          <span class="foot">No claim needed</span>
        </mat-card>
      </div>

      @for (c of s.unassignedCards; track c.cardLast4) {
        <div class="banner" role="status">
          <mat-icon aria-hidden="true">help</mat-icon>
          <span>The <strong>card ending {{ c.cardLast4 }}</strong> has {{ c.count }} {{ c.count === 1 ? 'charge' : 'charges' }} ({{ money(c.totalPaise) }}) but isn't assigned to anyone.</span>
          <button mat-button (click)="assign(c)">Assign to a person</button>
        </div>
      }
    }

    <mat-tab-group [selectedIndex]="tabIndex()" (selectedIndexChange)="setTab($event)" mat-stretch-tabs="false" mat-align-tabs="start" animationDuration="0ms">
      @for (t of tabs; track t.status) {
        <mat-tab [label]="t.label + (t.status === 'unmatched' && summary() ? ' (' + summary()!.unmatched.count + ')' : '')" />
      }
    </mat-tab-group>
    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

    @if (tab() === 'imports') {
      <table mat-table [dataSource]="imports()" class="table">
        <ng-container matColumnDef="file">
          <th mat-header-cell *matHeaderCellDef>Statement</th>
          <td mat-cell *matCellDef="let i"><div class="strong">{{ i.fileName }}</div><div class="sub2">{{ i.createdAt | date: 'd MMM y, h:mm a' }}@if (i.uploadedBy) { · {{ i.uploadedBy }} }</div></td>
        </ng-container>
        <ng-container matColumnDef="period">
          <th mat-header-cell *matHeaderCellDef>Charges dated</th>
          <td mat-cell *matCellDef="let i">@if (i.firstDate) { {{ date(i.firstDate) }} – {{ date(i.lastDate) }} } @else { — }</td>
        </ng-container>
        <ng-container matColumnDef="rows">
          <th mat-header-cell *matHeaderCellDef>Rows</th>
          <td mat-cell *matCellDef="let i">
            <div>{{ i.importedCount }} new · {{ i.autoMatchedCount }} matched automatically</div>
            <div class="sub2">@if (i.duplicateCount) { {{ i.duplicateCount }} already imported · }{{ i.skippedCount }} credits skipped@if (i.errorCount) { · <span class="warn">{{ i.errorCount }} unreadable</span> }</div>
            @if (i.errors.length) {
              <details class="sub2"><summary>Unreadable rows</summary><ul>@for (e of i.errors; track e.row) { <li>Line {{ e.row }}: {{ e.message }}</li> }</ul></details>
            }
          </td>
        </ng-container>
        <ng-container matColumnDef="total">
          <th mat-header-cell *matHeaderCellDef class="num">New charges</th>
          <td mat-cell *matCellDef="let i" class="num strong">{{ money(i.totalPaise) }}</td>
        </ng-container>
        <ng-container matColumnDef="view">
          <th mat-header-cell *matHeaderCellDef><span class="cdk-visually-hidden">Actions</span></th>
          <td mat-cell *matCellDef="let i" class="num"><button mat-button (click)="showImport(i)" [disabled]="!i.importedCount">View charges</button></td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="importColumns"></tr>
        <tr mat-row *matRowDef="let row; columns: importColumns"></tr>
        <tr class="mat-row" *matNoDataRow><td class="mat-cell empty" [attr.colspan]="importColumns.length">@if (!loading()) { No statements imported yet. }</td></tr>
      </table>
    } @else {
      <div class="filters">
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="filter">
          <mat-label>Cardholder</mat-label>
          <mat-select [ngModel]="holder()" (ngModelChange)="setHolder($event)">
            <mat-option value="">Everyone</mat-option>
            @for (h of holderOptions(); track h.id) { <mat-option [value]="h.id">{{ h.name }}</mat-option> }
            <mat-option value="unassigned">Cards not assigned</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="filter search">
          <mat-label>Search merchant, card or reference</mat-label>
          <mat-icon matPrefix>search</mat-icon>
          <input matInput [ngModel]="q()" (ngModelChange)="search($event)" />
        </mat-form-field>
        @if (importFilter(); as f) {
          <span class="chip">From {{ f.fileName }} <button mat-icon-button (click)="clearImport()" aria-label="Show all statements"><mat-icon>close</mat-icon></button></span>
        }
        <span class="spacer"></span>
        @if (tab() === 'unmatched' && holder() && holder() !== 'unassigned') {
          <button mat-stroked-button (click)="remind([holder()])"><mat-icon>notifications_active</mat-icon> Remind {{ holderName(holder()) }}</button>
        }
      </div>

      <table mat-table [dataSource]="rows()" class="table">
        <ng-container matColumnDef="date">
          <th mat-header-cell *matHeaderCellDef>Date</th>
          <td mat-cell *matCellDef="let t">
            <div>{{ date(t.date) }}</div>
            @if (t.status === 'unmatched') { <div class="age" [class.overdue]="t.ageDays > overdueDays">{{ t.ageDays }} {{ t.ageDays === 1 ? 'day' : 'days' }} old</div> }
          </td>
        </ng-container>
        <ng-container matColumnDef="holder">
          <th mat-header-cell *matHeaderCellDef>Cardholder</th>
          <td mat-cell *matCellDef="let t"><div>{{ t.holder?.name ?? 'Not assigned' }}</div><div class="sub2">Card ending {{ t.cardLast4 }}</div></td>
        </ng-container>
        <ng-container matColumnDef="merchant">
          <th mat-header-cell *matHeaderCellDef>Merchant</th>
          <td mat-cell *matCellDef="let t"><div>{{ t.merchant }}</div>@if (t.reference) { <div class="sub2">Ref {{ t.reference }}</div> }</td>
        </ng-container>
        <ng-container matColumnDef="amount">
          <th mat-header-cell *matHeaderCellDef class="num">Amount</th>
          <td mat-cell *matCellDef="let t" class="num strong">{{ money(t.amountPaise) }}</td>
        </ng-container>
        <ng-container matColumnDef="state">
          <th mat-header-cell *matHeaderCellDef>{{ tab() === 'matched' ? 'Claim' : tab() === 'ignored' ? 'Reason' : 'Status' }}</th>
          <td mat-cell *matCellDef="let t">
            @if (t.match; as m) {
              <a [routerLink]="['/claims', m.claimId]" class="link">{{ m.claimNumber }}</a> <span class="sub2">{{ statusLabel(m.claimStatus) }}</span>
              <div class="sub2">{{ m.claimTitle }} · {{ m.by === 'manual' ? 'matched by ' + (m.byName ?? 'finance') : 'matched automatically' }}</div>
            } @else if (t.status === 'ignored') {
              <span class="sub2">{{ t.ignoredReason }}</span>
            } @else if (!t.holder) {
              <span class="pill warn">Assign the card first</span>
            } @else {
              <span class="pill">No claim yet</span>
              @if (t.lastRemindedAt) { <div class="sub2">Reminded {{ t.lastRemindedAt | date: 'd MMM' }}</div> }
            }
          </td>
        </ng-container>
        <ng-container matColumnDef="actions">
          <th mat-header-cell *matHeaderCellDef><span class="cdk-visually-hidden">Actions</span></th>
          <td mat-cell *matCellDef="let t" class="num nowrap">
            @if (t.status === 'unmatched') {
              <button mat-stroked-button (click)="openMatch(t)" [disabled]="!t.holder">Match…</button>
              <button mat-icon-button [matMenuTriggerFor]="rowMenu" [matMenuTriggerData]="{ t }" [attr.aria-label]="'More actions for ' + t.merchant"><mat-icon>more_vert</mat-icon></button>
            } @else if (t.status === 'matched') {
              <button mat-button (click)="unmatch(t)">Unmatch</button>
            } @else {
              <button mat-button (click)="restore(t)">Restore</button>
            }
          </td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="columns"></tr>
        <tr mat-row *matRowDef="let row; columns: columns"></tr>
        <tr class="mat-row" *matNoDataRow>
          <td class="mat-cell empty" [attr.colspan]="columns.length">
            @if (!loading()) {
              @if (tab() === 'unmatched' && !q() && !holder()) { <mat-icon aria-hidden="true" class="done">task_alt</mat-icon><div>Every card charge has a claim.</div> }
              @else { No charges here. }
            }
          </td>
        </tr>
      </table>
      <mat-menu #rowMenu="matMenu">
        <ng-template matMenuContent let-t="t">
          <button mat-menu-item (click)="openIgnore(t)"><mat-icon>do_not_disturb_on</mat-icon> Ignore (no claim needed)…</button>
          @if (t.holder) { <button mat-menu-item (click)="remind([t.holder.id])"><mat-icon>notifications_active</mat-icon> Remind {{ t.holder.name }}</button> }
        </ng-template>
      </mat-menu>
      <mat-paginator [length]="total()" [pageIndex]="page() - 1" [pageSize]="pageSize" [hidePageSize]="true" (page)="onPage($event)" aria-label="Pages" />
    }
  `,
  styles: `
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    h1 { font: var(--mat-sys-headline-medium); margin: 0; }
    .sub { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); margin: 4px 0 0; max-width: 720px; }
    .sub2 { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .actions { display: flex; gap: 8px; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; margin: 20px 0 12px; }
    .tile { padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; }
    .tile.attention { border-color: #c98a00; }
    .label { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .value { font: var(--mat-sys-headline-small); }
    .value .small { font: var(--mat-sys-title-small); color: var(--mat-sys-on-surface-variant); }
    .foot { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); display: flex; align-items: center; gap: 4px; }
    .foot mat-icon { font-size: 16px; width: 16px; height: 16px; color: #8a5300; }
    .banner { display: flex; align-items: center; gap: 10px; padding: 6px 8px 6px 14px; border-radius: 12px; background: #fff4d6; color: #4a3600; margin-bottom: 8px; flex-wrap: wrap; }
    .banner span { flex: 1; }
    .filters { display: flex; gap: 12px; align-items: center; margin: 12px 0 4px; flex-wrap: wrap; }
    .filter { width: 220px; }
    .filter.search { width: 300px; }
    .spacer { flex: 1; }
    .chip { display: inline-flex; align-items: center; gap: 2px; padding-left: 12px; border-radius: 16px; background: var(--mat-sys-secondary-container); font: var(--mat-sys-label-large); }
    .table { width: 100%; }
    .strong { font-weight: 500; }
    .num { text-align: right; }
    .nowrap { white-space: nowrap; }
    .link { color: var(--mat-sys-primary); font-weight: 500; text-decoration: none; }
    .link:hover { text-decoration: underline; }
    .age { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .age.overdue { color: #8a5300; font-weight: 500; }
    .pill { padding: 2px 10px; border-radius: 12px; font: var(--mat-sys-label-medium); background: var(--mat-sys-surface-container-high); }
    .pill.warn { background: #fff0c2; color: #5c4400; }
    .warn { color: #8a5300; }
    details ul { margin: 4px 0; padding-left: 18px; }
    .empty { padding: 40px; text-align: center; color: var(--mat-sys-on-surface-variant); }
    .empty .done { font-size: 40px; width: 40px; height: 40px; color: #1b6b3a; }
    .error { color: var(--mat-sys-error); background: var(--mat-sys-error-container); padding: 8px 12px; border-radius: 8px; }
  `,
})
export class CardsPage implements OnInit {
  private readonly api = inject(CardsApi);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  protected readonly tabs = TABS;
  protected readonly overdueDays = OVERDUE_DAYS;
  protected readonly columns = ['date', 'holder', 'merchant', 'amount', 'state', 'actions'];
  protected readonly importColumns = ['file', 'period', 'rows', 'total', 'view'];
  protected readonly pageSize = 25;
  protected readonly tab = signal<CardTxnStatus | 'imports'>('unmatched');
  protected readonly tabIndex = computed(() => TABS.findIndex((t) => t.status === this.tab()));
  protected readonly summary = signal<CardSummary | null>(null);
  protected readonly rows = signal<CardTxn[]>([]);
  protected readonly imports = signal<CardImport[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly holder = signal('');
  protected readonly q = signal('');
  protected readonly importFilter = signal<CardImport | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly money = formatInr;
  protected readonly date = shortDate;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private knownHolders = signal<{ id: string; name: string }[]>([]);

  protected readonly holderOptions = computed(() => {
    const map = new Map<string, string>();
    for (const h of this.summary()?.holdersWithOpen ?? []) map.set(h.id, h.name);
    for (const h of this.knownHolders()) map.set(h.id, h.name);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });
  protected readonly matchedShare = computed(() => {
    const s = this.summary();
    const all = (s?.matched.count ?? 0) + (s?.unmatched.count ?? 0) + (s?.ignored.count ?? 0);
    return all ? Math.round(((s?.matched.count ?? 0) / all) * 100) : 0;
  });

  ngOnInit() {
    void this.refresh();
  }

  protected statusLabel(s: string) {
    return STATUS_LABELS[s as keyof typeof STATUS_LABELS] ?? s;
  }
  protected holderName(id: string) {
    return this.holderOptions().find((h) => h.id === id)?.name.split(' ')[0] ?? '';
  }

  protected setTab(i: number) {
    this.tab.set(TABS[i].status);
    this.page.set(1);
    void this.loadRows();
  }
  protected setHolder(h: string) {
    this.holder.set(h);
    this.page.set(1);
    void this.loadRows();
  }
  protected search(q: string) {
    this.q.set(q);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.page.set(1);
      void this.loadRows();
    }, 300);
  }
  protected onPage(e: PageEvent) {
    this.page.set(e.pageIndex + 1);
    void this.loadRows();
  }
  protected showImport(i: CardImport) {
    this.importFilter.set(i);
    this.holder.set('');
    this.q.set('');
    this.tab.set('unmatched');
    // show everything from that statement, whatever its state
    void this.loadRows(true);
  }
  protected clearImport() {
    this.importFilter.set(null);
    void this.loadRows();
  }

  protected openImport() {
    this.dialog
      .open<ImportDialog, void, CardImport>(ImportDialog, { autoFocus: 'dialog', width: '760px', maxWidth: '94vw' })
      .afterClosed()
      .subscribe((r) => {
        if (!r) return;
        this.importFilter.set(null);
        void this.refresh();
      });
  }

  protected openMatch(t: CardTxn) {
    this.dialog.open<MatchDialog, CardTxn, CardTxn>(MatchDialog, { data: t, width: '680px', maxWidth: '94vw' }).afterClosed().subscribe((res) => {
      if (!res) return;
      this.snack.open(`Matched to ${res.match?.claimNumber}`, undefined, { duration: 3000 });
      void this.refresh();
    });
  }
  protected openIgnore(t: CardTxn) {
    this.dialog.open<IgnoreDialog, CardTxn, CardTxn>(IgnoreDialog, { data: t, width: '560px', maxWidth: '94vw' }).afterClosed().subscribe((res) => {
      if (!res) return;
      this.snack.open('Charge ignored', 'Undo', { duration: 5000 }).onAction().subscribe(() => void this.restore(res));
      void this.refresh();
    });
  }
  protected assign(c: { cardLast4: string; count: number; totalPaise: number }) {
    this.dialog
      .open<AssignCardDialog, typeof c, { assigned: number; matched: number; holderName: string }>(AssignCardDialog, { data: c, width: '520px', maxWidth: '94vw' })
      .afterClosed()
      .subscribe((res) => {
        if (!res) return;
        this.snack.open(`Card ending ${c.cardLast4} assigned to ${res.holderName}${res.matched ? `; ${res.matched} matched to claims` : ''}`, undefined, { duration: 5000 });
        void this.refresh();
      });
  }

  protected async unmatch(t: CardTxn) {
    if (!confirm(`Unmatch this charge from ${t.match?.claimNumber}? It goes back to "Needs a claim".`)) return;
    await this.act(() => this.api.unmatch(t.id), 'Charge unmatched');
  }
  protected async restore(t: CardTxn) {
    await this.act(() => this.api.restore(t.id), 'Charge restored');
  }
  protected async rematch() {
    await this.act(async () => {
      const r = await this.api.autoMatch();
      return r.matched ? `${r.matched} ${r.matched === 1 ? 'charge' : 'charges'} matched` : 'No new matches found';
    });
  }
  protected async remind(holderIds?: string[]) {
    await this.act(async () => {
      const r = await this.api.remind(holderIds);
      return r.reminded
        ? `Reminder sent to ${r.reminded} ${r.reminded === 1 ? 'person' : 'people'} about ${r.charges} ${r.charges === 1 ? 'charge' : 'charges'}`
        : 'Everyone with open charges was already reminded in the last 24 hours';
    });
  }
  protected async downloadSample() {
    try {
      saveBlob(await this.api.sample(), 'sample-card-statement.csv');
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  private async act(fn: () => Promise<unknown>, done?: string) {
    try {
      const msg = await fn();
      this.snack.open(typeof msg === 'string' ? msg : (done ?? 'Done'), undefined, { duration: 4000 });
      await this.refresh();
    } catch (err) {
      this.snack.open(toApiError(err).message, 'Dismiss', { duration: 6000 });
    }
  }

  private async refresh() {
    try {
      this.summary.set(await this.api.summary());
    } catch (err) {
      this.error.set(toApiError(err).message);
    }
    await this.loadRows();
  }

  private async loadRows(allStatuses = false) {
    this.loading.set(true);
    this.error.set(null);
    try {
      if (this.tab() === 'imports') {
        this.imports.set((await this.api.imports()).items);
      } else {
        const res = await this.api.list({
          status: allStatuses || this.importFilter() ? undefined : (this.tab() as CardTxnStatus),
          holder: this.holder() || undefined,
          q: this.q() || undefined,
          importId: this.importFilter()?.id,
          page: this.page(),
          pageSize: this.pageSize,
        });
        this.rows.set(res.items);
        this.total.set(res.total);
        const seen = new Map(this.knownHolders().map((h) => [h.id, h]));
        for (const t of res.items) if (t.holder) seen.set(t.holder.id, t.holder);
        this.knownHolders.set([...seen.values()]);
      }
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.loading.set(false);
    }
  }
}
