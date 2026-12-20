import { Component, input } from '@angular/core';
import type { ClaimStatus } from '../../core/claims.api';

export const STATUS_LABELS: Record<ClaimStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Awaiting manager',
  MANAGER_APPROVED: 'Awaiting finance',
  FINANCE_APPROVED: 'Approved, to be paid',
  REIMBURSED: 'Reimbursed',
  RETURNED: 'Returned for changes',
  REJECTED: 'Rejected',
  CANCELLED: 'Withdrawn',
};

/** Coloured status pill; the text always carries the meaning, colour only supports it. */
@Component({
  selector: 'app-claim-status',
  template: `<span class="pill" [class]="'pill ' + (paidByCard() ? 'reimbursed' : status().toLowerCase())">{{ label() }}</span>`,
  styles: `
    .pill { display: inline-block; padding: 2px 10px; border-radius: 12px; font: var(--mat-sys-label-medium); white-space: nowrap; }
    .draft { background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface-variant); }
    .submitted, .manager_approved { background: #dbe8ff; color: #0b3a82; }
    .finance_approved { background: #e3f4d7; color: #245012; }
    .reimbursed { background: #c8ecd2; color: #0f4d24; }
    .returned { background: #fff0c2; color: #5c4400; }
    .rejected { background: #ffdad6; color: #8c1d18; }
    .cancelled { background: var(--mat-sys-surface-container); color: var(--mat-sys-on-surface-variant); text-decoration: line-through; }
  `,
})
export class ClaimStatusPill {
  readonly status = input.required<ClaimStatus>();
  /** Own-money part of the claim; when it is 0 an approved claim is finished (the card already paid). */
  readonly reimbursablePaise = input<number | null>(null);
  protected paidByCard = () => this.status() === 'FINANCE_APPROVED' && this.reimbursablePaise() === 0;
  protected label = () => (this.paidByCard() ? 'Approved, paid by card' : STATUS_LABELS[this.status()]);
}
