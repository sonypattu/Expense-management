import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface PayeeGroup {
  employee: { id: string; name: string; email: string; employeeCode: string | null; departmentName: string };
  totalPaise: number;
  claims: { id: string; number: string; title: string; totalPaise: number; approvedAt?: string | null; status?: string }[];
}

export interface BatchSummary {
  id: string;
  number: string;
  status: 'draft' | 'paid';
  claimCount: number;
  employeeCount: number;
  totalPaise: number;
  createdAt: string;
  createdBy: string | null;
  paidAt: string | null;
  paidBy: string | null;
  paymentReference: string | null;
}

export interface BatchDetail extends BatchSummary {
  note: string;
  lines: PayeeGroup[];
}

export type BudgetState = 'none' | 'ok' | 'warning' | 'over';

export interface BudgetRow {
  departmentId: string;
  departmentName: string;
  departmentCode: string;
  headName: string | null;
  budgetPaise: number | null;
  spentPaise: number;
  committedPaise: number;
  remainingPaise: number | null;
  usedPercent: number | null;
  state: BudgetState;
}

export interface BudgetSummary {
  month: string;
  departments: BudgetRow[];
  totals: { budgetPaise: number; spentPaise: number; committedPaise: number };
  canEdit?: boolean;
  copied?: number;
}

export interface ReportSummary {
  from: string;
  to: string;
  approvedPaise: number;
  reimbursedPaise: number;
  awaitingPaymentPaise: number;
  pendingApprovalPaise: number;
  approvedClaims: number;
  rejectedClaims: number;
  approvedBills: number;
  overLimitPercent: number;
  avgApprovalDays: number | null;
  approvalSampleSize: number;
}

export type GroupBy = 'month' | 'category' | 'department' | 'employee' | 'merchant';

export interface SpendRow {
  key: string;
  label: string;
  totalPaise: number;
  billCount: number;
  claimCount: number;
}

/** Reimbursements, budgets and reports (M5). */
@Injectable({ providedIn: 'root' })
export class FinanceApi {
  private readonly http = inject(HttpClient);

  readyToPay() {
    return firstValueFrom(this.http.get<{ groups: PayeeGroup[]; totalPaise: number; claimCount: number }>('/api/v1/reimbursements/ready'));
  }
  batches() {
    return firstValueFrom(this.http.get<{ items: BatchSummary[] }>('/api/v1/reimbursements'));
  }
  batch(id: string) {
    return firstValueFrom(this.http.get<BatchDetail>(`/api/v1/reimbursements/${id}`));
  }
  createBatch(claimIds: string[], note?: string) {
    return firstValueFrom(this.http.post<BatchDetail & { skipped: number }>('/api/v1/reimbursements', { claimIds, note }));
  }
  deleteBatch(id: string) {
    return firstValueFrom(this.http.delete<void>(`/api/v1/reimbursements/${id}`));
  }
  markPaid(id: string, paymentReference: string, paidOn: string) {
    return firstValueFrom(this.http.post<BatchDetail>(`/api/v1/reimbursements/${id}/mark-paid`, { paymentReference, paidOn }));
  }
  payoutFile(id: string) {
    return firstValueFrom(this.http.get(`/api/v1/reimbursements/${id}/export.csv`, { responseType: 'blob' }));
  }

  budgets(month: string) {
    return firstValueFrom(this.http.get<BudgetSummary>('/api/v1/budgets/summary', { params: { month } }));
  }
  setBudget(departmentId: string, month: string, amountPaise: number | null) {
    return firstValueFrom(this.http.put<BudgetSummary>('/api/v1/budgets', { departmentId, month, amountPaise }));
  }
  copyBudgets(from: string, to: string) {
    return firstValueFrom(this.http.post<BudgetSummary>('/api/v1/budgets/copy', { from, to }));
  }

  summary(from: string, to: string) {
    return firstValueFrom(this.http.get<ReportSummary>('/api/v1/reports/summary', { params: { from, to } }));
  }
  spend(from: string, to: string, groupBy: GroupBy, scope: 'approved' | 'all' = 'approved') {
    const params = new HttpParams().set('from', from).set('to', to).set('groupBy', groupBy).set('scope', scope);
    return firstValueFrom(this.http.get<{ rows: SpendRow[] }>('/api/v1/reports/spend', { params }));
  }
  spendCsv(from: string, to: string, scope: 'approved' | 'all' = 'approved') {
    return firstValueFrom(this.http.get('/api/v1/reports/spend.csv', { params: { from, to, scope }, responseType: 'blob' }));
  }
}

/** Saves a downloaded blob as a file. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "2026-12" for today in India. */
export const currentMonthIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);

export function shiftMonth(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

export const monthLabel = (key: string) => new Date(`${key}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Compact Indian amounts for axes and tiles: ₹950, ₹12.5K, ₹3.2L, ₹1.1Cr. */
export function compactInr(paise: number): string {
  const r = paise / 100;
  const fmt = (n: number) => (n >= 100 ? Math.round(n).toString() : n.toFixed(1).replace(/\.0$/, ''));
  if (r >= 1_00_00_000) return `₹${fmt(r / 1_00_00_000)}Cr`;
  if (r >= 1_00_000) return `₹${fmt(r / 1_00_000)}L`;
  if (r >= 1_000) return `₹${fmt(r / 1_000)}K`;
  return `₹${Math.round(r)}`;
}
