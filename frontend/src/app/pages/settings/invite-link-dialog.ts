import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import type { InviteResponse } from '../../core/models';

/** Shows the invitation link to share (email delivery is a later addition). */
@Component({
  selector: 'app-invite-link-dialog',
  imports: [DatePipe, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatIconModule],
  template: `
    <h2 mat-dialog-title>Invitation ready for {{ data.user.name }}</h2>
    <mat-dialog-content>
      <p>Send this link to <strong>{{ data.user.email }}</strong>. They'll choose a password and join your organisation.</p>
      <mat-form-field appearance="outline" class="link">
        <mat-label>Invitation link</mat-label>
        <input matInput [value]="data.inviteUrl" readonly #link (focus)="link.select()" />
        <button mat-icon-button matSuffix (click)="copy()" [attr.aria-label]="copied() ? 'Copied' : 'Copy link'">
          <mat-icon>{{ copied() ? 'check' : 'content_copy' }}</mat-icon>
        </button>
      </mat-form-field>
      <p class="hint">The link works once and expires on {{ data.expiresAt | date: 'd MMM y, h:mm a' }}. Treat it like a password.</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button mat-dialog-close>Done</button>
    </mat-dialog-actions>
  `,
  styles: `
    .link { width: 100%; min-width: min(520px, 80vw); }
    .hint { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); }
  `,
})
export class InviteLinkDialog {
  protected readonly data = inject<InviteResponse>(MAT_DIALOG_DATA);
  protected readonly copied = signal(false);

  protected async copy() {
    try {
      await navigator.clipboard.writeText(this.data.inviteUrl);
      this.copied.set(true);
    } catch {
      /* the field is selectable as a fallback */
    }
  }
}
