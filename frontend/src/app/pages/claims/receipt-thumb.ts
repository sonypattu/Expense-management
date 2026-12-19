import { Component, Injectable, OnInit, inject, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { ClaimsApi, type Receipt } from '../../core/claims.api';

/**
 * Receipt files need the access token, so they are fetched as blobs and shown via object URLs
 * (an <img src="/api/..."> would be sent without the Authorization header).
 */
@Injectable({ providedIn: 'root' })
export class ReceiptFiles {
  private readonly api = inject(ClaimsApi);
  private readonly cache = new Map<string, Promise<string>>();

  url(id: string): Promise<string> {
    let p = this.cache.get(id);
    if (!p) {
      p = this.api.receiptFile(id).then((blob) => URL.createObjectURL(blob));
      p.catch(() => this.cache.delete(id));
      this.cache.set(id, p);
    }
    return p;
  }
}

@Component({
  selector: 'app-receipt-viewer',
  imports: [MatDialogModule, MatButtonModule],
  template: `
    <h2 mat-dialog-title>{{ data.receipt.filename }}</h2>
    <mat-dialog-content class="viewer">
      @if (data.receipt.contentType === 'application/pdf' && !data.receipt.isDemo) {
        <iframe [src]="safeUrl" title="Receipt PDF"></iframe>
      } @else {
        <img [src]="data.url" [alt]="'Receipt ' + data.receipt.filename" />
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <a mat-button [href]="data.url" [attr.download]="data.receipt.filename">Download</a>
      <button mat-flat-button mat-dialog-close>Close</button>
    </mat-dialog-actions>
  `,
  styles: `
    .viewer { display: flex; justify-content: center; }
    img { max-width: 100%; max-height: 70vh; }
    iframe { width: min(800px, 80vw); height: 70vh; border: 0; }
  `,
})
export class ReceiptViewer {
  protected readonly data = inject<{ receipt: Receipt; url: string }>(MAT_DIALOG_DATA);
  protected readonly safeUrl: SafeResourceUrl = inject(DomSanitizer).bypassSecurityTrustResourceUrl(this.data.url);
}

@Component({
  selector: 'app-receipt-thumb',
  imports: [MatIconModule, MatButtonModule, MatTooltipModule, MatDialogModule],
  template: `
    <div class="thumb" [class.dup]="receipt().duplicateOf">
      <button type="button" class="open" (click)="open()" [attr.aria-label]="'View receipt ' + receipt().filename">
        @if (src() && isImage()) {
          <img [src]="src()" alt="" />
        } @else {
          <mat-icon aria-hidden="true">{{ receipt().contentType === 'application/pdf' ? 'picture_as_pdf' : 'receipt' }}</mat-icon>
        }
      </button>
      <span class="name" [matTooltip]="receipt().filename">{{ receipt().filename }}</span>
      @if (removable()) {
        <button mat-icon-button type="button" class="remove" (click)="remove.emit()" [attr.aria-label]="'Remove ' + receipt().filename">
          <mat-icon>close</mat-icon>
        </button>
      }
    </div>
  `,
  styles: `
    .thumb { position: relative; width: 96px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
    .open { width: 96px; height: 96px; border: 1px solid var(--mat-sys-outline-variant); border-radius: 8px; background: var(--mat-sys-surface-container-low); display: grid; place-items: center; overflow: hidden; cursor: pointer; padding: 0; }
    .dup .open { border: 2px solid #c77700; }
    img { width: 100%; height: 100%; object-fit: cover; }
    mat-icon { font-size: 36px; width: 36px; height: 36px; color: var(--mat-sys-on-surface-variant); }
    .name { font: var(--mat-sys-body-small); max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .remove { position: absolute; top: -12px; right: -12px; transform: scale(0.8); background: var(--mat-sys-surface); }
  `,
})
export class ReceiptThumb implements OnInit {
  readonly receipt = input.required<Receipt>();
  readonly removable = input(false);
  readonly remove = output<void>();
  private readonly files = inject(ReceiptFiles);
  private readonly dialog = inject(MatDialog);
  protected readonly src = signal<string | null>(null);

  protected isImage = () => this.receipt().contentType.startsWith('image/') || this.receipt().isDemo;

  ngOnInit() {
    if (this.isImage()) this.files.url(this.receipt().id).then((u) => this.src.set(u)).catch(() => undefined);
  }

  protected async open() {
    const url = await this.files.url(this.receipt().id);
    this.dialog.open(ReceiptViewer, { data: { receipt: this.receipt(), url }, maxWidth: '90vw' });
  }
}
