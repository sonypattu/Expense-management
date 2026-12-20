import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type ClaimStatus = 'DRAFT' | 'SUBMITTED' | 'MANAGER_APPROVED' | 'FINANCE_APPROVED' | 'REIMBURSED' | 'RETURNED' | 'REJECTED' | 'CANCELLED';

export interface Violation {
  rule: string;
  severity: 'soft' | 'hard';
  message: string;
}

export interface PolicyRules {
  maxPerItemPaise: number | null;
  maxPerDayPaise: number | null;
  maxPerMonthPaise: number | null;
  receiptRequiredAbovePaise: number | null;
  blocked: boolean;
  maxAgeDays: number | null;
  requiresProject: boolean;
}

export interface Category {
  id: string;
  name: string;
  code: string;
  icon: string;
  glCode: string | null;
  active: boolean;
  policy: PolicyRules;
}

export interface Receipt {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
  isDemo: boolean;
  duplicateOf?: { receiptId: string; claimNumber?: string; uploadedBy?: string; uploadedAt: string } | null;
}

export interface ClaimItem {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  merchant: string;
  description: string;
  expenseDate: string;
  amountPaise: number;
  taxPaise: number | null;
  gstin: string;
  paymentMode: 'personal' | 'corporate_card';
  /** The card statement charge this bill is matched to, if any. */
  card: { transactionId: string; cardLast4: string; date: string; amountPaise: number; merchant: string; by: 'auto' | 'manual' | null } | null;
  receipts: Receipt[];
  violations: Violation[];
  justification: string;
}

export interface ClaimEvent {
  type: string;
  fromStatus: ClaimStatus | null;
  toStatus: ClaimStatus | null;
  comment: string;
  at: string;
  actor: { id: string; name: string };
}

export interface ClaimDetail {
  id: string;
  number: string;
  title: string;
  purpose: string;
  projectCode: string;
  status: ClaimStatus;
  currentLevel: 'manager' | 'finance' | null;
  /** Approver actions the signed-in user may take now. */
  myActions: ('approve' | 'return' | 'reject')[];
  totalPaise: number;
  /** Bills paid with the employee's own money: what is paid back to them. */
  reimbursablePaise: number;
  /** Bills paid with the company card: already paid, never reimbursed. */
  cardPaise: number;
  employee: { id: string; name: string };
  currentApprover: { id: string; name: string } | null;
  submittedAt: string | null;
  reimbursedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: ClaimItem[];
  approvals: { level: 'manager' | 'finance'; decision: string; comment: string; at: string; approver: { id: string; name: string } }[];
  events: ClaimEvent[];
}

export interface ClaimSummary {
  id: string;
  number: string;
  title: string;
  status: ClaimStatus;
  totalPaise: number;
  /** Own-money part, paid back to the employee; 0 when every bill was on the company card. */
  reimbursablePaise: number;
  itemCount: number;
  firstExpenseDate: string | null;
  softViolations: number;
  hardViolations: number;
  currentApproverName: string | null;
  submittedAt: string | null;
  createdAt: string;
}

export interface InboxClaim extends ClaimSummary {
  employee: { id: string; name: string };
  departmentName: string;
  level?: 'manager' | 'finance' | null;
  myDecision?: { level: 'manager' | 'finance'; decision: 'approved' | 'rejected' | 'returned'; comment: string; at: string };
}

export interface BulkResult {
  approved: number;
  failed: number;
  results: { id: string; ok: boolean; number?: string; error?: string }[];
}

export interface ClaimList {
  items: ClaimSummary[];
  page: number;
  pageSize: number;
  total: number;
  /** Per status: claims, their total, the own-money part, and how many were paid entirely on the company card. */
  byStatus: Partial<Record<ClaimStatus, { count: number; totalPaise: number; reimbursablePaise: number; cardOnly: number }>>;
}

export interface ClaimItemInput {
  _id?: string;
  categoryId: string;
  merchant: string;
  description?: string;
  expenseDate: string; // YYYY-MM-DD
  amountPaise: number;
  taxPaise?: number | null;
  gstin?: string;
  paymentMode?: 'personal' | 'corporate_card';
  receiptIds: string[];
  justification?: string;
}

export interface ClaimInput {
  title: string;
  purpose?: string;
  projectCode?: string;
  items: ClaimItemInput[];
}

export interface PolicyCheckItem {
  categoryId: string | null;
  expenseDate: string | null;
  amountPaise: number | null;
  receiptCount: number;
}

@Injectable({ providedIn: 'root' })
export class ClaimsApi {
  private readonly http = inject(HttpClient);

  list(status?: string, page = 1, pageSize = 20) {
    let params = new HttpParams().set('page', page).set('pageSize', pageSize);
    if (status) params = params.set('status', status);
    return firstValueFrom(this.http.get<ClaimList>('/api/v1/claims', { params }));
  }
  get(id: string) {
    return firstValueFrom(this.http.get<ClaimDetail>(`/api/v1/claims/${id}`));
  }
  create(input: ClaimInput) {
    return firstValueFrom(this.http.post<ClaimDetail>('/api/v1/claims', input));
  }
  update(id: string, input: ClaimInput) {
    return firstValueFrom(this.http.put<ClaimDetail>(`/api/v1/claims/${id}`, input));
  }
  submit(id: string) {
    return firstValueFrom(this.http.post<ClaimDetail>(`/api/v1/claims/${id}/submit`, {}));
  }
  cancel(id: string, comment?: string) {
    return firstValueFrom(this.http.post<ClaimDetail>(`/api/v1/claims/${id}/cancel`, { comment }));
  }
  delete(id: string) {
    return firstValueFrom(this.http.delete<void>(`/api/v1/claims/${id}`));
  }
  inbox() {
    return firstValueFrom(this.http.get<{ items: InboxClaim[]; total: number }>('/api/v1/approvals/inbox'));
  }
  history() {
    return firstValueFrom(this.http.get<{ items: InboxClaim[]; total: number }>('/api/v1/approvals/history'));
  }
  decide(id: string, decision: 'approve' | 'return' | 'reject', comment: string) {
    return firstValueFrom(this.http.post<ClaimDetail>(`/api/v1/claims/${id}/${decision}`, { comment }));
  }
  bulkApprove(claimIds: string[]) {
    return firstValueFrom(this.http.post<BulkResult>('/api/v1/approvals/bulk-approve', { claimIds }));
  }
  policyCheck(items: PolicyCheckItem[], projectCode: string, claimId?: string) {
    return firstValueFrom(this.http.post<{ items: Violation[][] }>('/api/v1/claims/policy-check', { items, projectCode, claimId }));
  }

  categories(all = false) {
    return firstValueFrom(this.http.get<{ items: Category[] }>('/api/v1/categories', { params: all ? { all: 'true' } : {} }));
  }
  createCategory(input: Partial<Category> & { name: string; code: string }) {
    return firstValueFrom(this.http.post<Category>('/api/v1/categories', input));
  }
  updateCategory(id: string, input: Partial<Omit<Category, 'policy'>> & { policy?: Partial<PolicyRules> }) {
    return firstValueFrom(this.http.patch<Category>(`/api/v1/categories/${id}`, input));
  }

  uploadReceipt(file: File) {
    const form = new FormData();
    form.append('file', file, file.name);
    return firstValueFrom(this.http.post<Receipt>('/api/v1/receipts', form));
  }
  deleteReceipt(id: string) {
    return firstValueFrom(this.http.delete<void>(`/api/v1/receipts/${id}`));
  }
  receiptFile(id: string) {
    return firstValueFrom(this.http.get(`/api/v1/receipts/${id}/file`, { responseType: 'blob' }));
  }
}
