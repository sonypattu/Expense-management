import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type CardTxnStatus = 'unmatched' | 'matched' | 'ignored';

export interface CardTxn {
  id: string;
  cardLast4: string;
  holder: { id: string; name: string } | null;
  date: string; // YYYY-MM-DD
  merchant: string;
  reference: string | null;
  amountPaise: number;
  status: CardTxnStatus;
  match: {
    claimId: string;
    claimNumber: string;
    claimTitle: string;
    claimStatus: string;
    itemId: string;
    itemMerchant: string;
    itemDate: string | null;
    by: 'auto' | 'manual' | null;
    byName: string | null;
    at: string | null;
  } | null;
  ignoredReason: string | null;
  ageDays: number;
  lastRemindedAt: string | null;
  importId: string;
}

export interface CardTxnList {
  items: CardTxn[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CardSummary {
  unmatched: { count: number; totalPaise: number };
  matched: { count: number; totalPaise: number };
  ignored: { count: number; totalPaise: number };
  overdueCount: number;
  unassignedCards: { cardLast4: string; count: number; totalPaise: number }[];
  holdersWithOpen: { id: string; name: string; count: number; totalPaise: number; oldestDate: string }[];
}

export interface CardImport {
  id: string;
  fileName: string;
  uploadedBy: string | null;
  rowCount: number;
  importedCount: number;
  duplicateCount: number;
  skippedCount: number;
  errorCount: number;
  autoMatchedCount: number;
  totalPaise: number;
  firstDate: string | null;
  lastDate: string | null;
  createdAt: string | null;
  errors: { row: number; message: string }[];
  unknownCards?: string[];
}

export interface ImportPreview {
  columns: Partial<Record<'date' | 'card' | 'merchant' | 'amount' | 'debit' | 'credit' | 'type' | 'reference', string>>;
  statementCard: string | null;
  rowCount: number;
  newCount: number;
  duplicateCount: number;
  skipped: { row: number; reason: string }[];
  errors: { row: number; message: string }[];
  errorCount: number;
  unknownCards: string[];
  fullCardNumbersSeen: boolean;
  totalPaise: number;
  firstDate: string | null;
  lastDate: string | null;
  sample: { row: number; date: string; cardLast4: string; holderName: string | null; merchant: string; amountPaise: number }[];
}

export interface MatchCandidate {
  claimId: string;
  itemId: string;
  claimNumber: string;
  claimTitle: string;
  claimStatus: string;
  merchant: string;
  date: string;
  amountPaise: number;
  exactAmount: boolean;
  dayDiff: number;
  score: number;
}

export interface TxnQuery {
  status?: CardTxnStatus;
  holder?: string;
  q?: string;
  importId?: string;
  page?: number;
  pageSize?: number;
}

const params = (q: object) => {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
  return p;
};

/** Corporate card statements and matching (M6). */
@Injectable({ providedIn: 'root' })
export class CardsApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/card-transactions';

  summary() {
    return firstValueFrom(this.http.get<CardSummary>(`${this.base}/summary`));
  }
  list(q: TxnQuery) {
    return firstValueFrom(this.http.get<CardTxnList>(this.base, { params: params(q) }));
  }
  imports() {
    return firstValueFrom(this.http.get<{ items: CardImport[] }>(`${this.base}/imports`));
  }
  preview(file: File) {
    return firstValueFrom(this.http.post<ImportPreview>(`${this.base}/import/preview`, form(file)));
  }
  import(file: File) {
    return firstValueFrom(this.http.post<CardImport>(`${this.base}/import`, form(file)));
  }
  sample() {
    return firstValueFrom(this.http.get(`${this.base}/sample.csv`, { responseType: 'blob' }));
  }
  autoMatch() {
    return firstValueFrom(this.http.post<{ matched: number }>(`${this.base}/auto-match`, {}));
  }
  remind(holderIds?: string[]) {
    return firstValueFrom(this.http.post<{ reminded: number; charges: number }>(`${this.base}/remind`, holderIds ? { holderIds } : {}));
  }
  assignCard(cardLast4: string, userId: string) {
    return firstValueFrom(this.http.post<{ assigned: number; matched: number; holderName: string }>(`${this.base}/assign-card`, { cardLast4, userId }));
  }
  candidates(id: string) {
    return firstValueFrom(this.http.get<{ matchable: MatchCandidate[]; drafts: MatchCandidate[] }>(`${this.base}/${id}/candidates`));
  }
  match(id: string, claimId: string, itemId: string) {
    return firstValueFrom(this.http.post<CardTxn>(`${this.base}/${id}/match`, { claimId, itemId }));
  }
  unmatch(id: string) {
    return firstValueFrom(this.http.post<CardTxn>(`${this.base}/${id}/unmatch`, {}));
  }
  ignore(id: string, reason: string) {
    return firstValueFrom(this.http.post<CardTxn>(`${this.base}/${id}/ignore`, { reason }));
  }
  restore(id: string) {
    return firstValueFrom(this.http.post<CardTxn>(`${this.base}/${id}/restore`, {}));
  }

  // the signed-in person's own card
  mine(q: TxnQuery) {
    return firstValueFrom(this.http.get<CardTxnList>(`${this.base}/mine`, { params: params(q) }));
  }
  mySummary() {
    return firstValueFrom(this.http.get<CardSummary>(`${this.base}/mine/summary`));
  }
}

function form(file: File) {
  const f = new FormData();
  f.append('file', file, file.name);
  return f;
}

/** "2026-11-03" → "3 Nov 2026" */
export const shortDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
