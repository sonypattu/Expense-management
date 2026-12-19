import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { formatInr } from '../../core/money';
import { compactInr } from '../../core/finance.api';

export interface BarDatum {
  key: string;
  label: string;
  value: number; // paise
  detail?: string; // extra line in the tooltip, e.g. "12 bills · 5 claims"
}

/**
 * Single-series bar chart (one validated colour, so no legend): vertical for time,
 * horizontal for ranked categories. Thin bars with 4px rounded data ends on a square
 * baseline, hairline gridlines, a hover/focus tooltip per bar, and a table view.
 */
@Component({
  selector: 'app-bar-chart',
  imports: [MatButtonModule, MatIconModule],
  template: `
    <figure class="viz-root">
      <figcaption>
        <span class="title">{{ title() }}</span>
        @if (data().length) {
          <button mat-button class="toggle" (click)="showTable.set(!showTable())" [attr.aria-pressed]="showTable()">
            <mat-icon>{{ showTable() ? 'bar_chart' : 'table_rows' }}</mat-icon>{{ showTable() ? 'Chart' : 'Table' }}
          </button>
        }
      </figcaption>

      @if (!data().length) {
        <p class="empty">No spend in this period.</p>
      } @else if (showTable()) {
        <table class="table">
          <thead><tr><th scope="col">{{ labelHeader() }}</th><th scope="col" class="num">Amount</th>@if (hasDetail()) { <th scope="col">Details</th> }</tr></thead>
          <tbody>
            @for (d of data(); track d.key) {
              <tr><th scope="row">{{ d.label }}</th><td class="num">{{ money(d.value) }}</td>@if (hasDetail()) { <td>{{ d.detail }}</td> }</tr>
            }
          </tbody>
        </table>
      } @else if (orientation() === 'vertical') {
        <div #plot class="plot vertical" role="img" [attr.aria-label]="ariaSummary()">
          <svg [attr.viewBox]="'0 0 ' + W() + ' ' + H" aria-hidden="true">
            @for (t of ticks(); track t) {
              <line class="grid" [attr.x1]="PAD_L" [attr.x2]="W()" [attr.y1]="y(t)" [attr.y2]="y(t)" />
              <text class="axis" [attr.x]="PAD_L - 8" [attr.y]="y(t) + 4" text-anchor="end">{{ compact(t) }}</text>
            }
            @for (d of data(); track d.key; let i = $index) {
              <path class="bar" [class.dim]="active() !== null && active() !== i" [attr.d]="vBar(i, d.value)" />
              <rect class="hit" [attr.x]="PAD_L + i * band()" y="0" [attr.width]="band()" [attr.height]="H - PAD_B"
                    (mouseenter)="active.set(i)" (mouseleave)="active.set(null)" />
              @if (showXLabel(i)) {
                <text class="axis" [attr.x]="PAD_L + i * band() + band() / 2" [attr.y]="H - 6" text-anchor="middle">{{ d.label }}</text>
              }
            }
          </svg>
          <div class="focus-row" [style.left.px]="0">
            @for (d of data(); track d.key; let i = $index) {
              <button class="focus-target" [style.left.%]="((PAD_L + i * band()) / W()) * 100" [style.width.%]="(band() / W()) * 100"
                      (focus)="active.set(i)" (blur)="active.set(null)" [attr.aria-label]="d.label + ': ' + money(d.value) + (d.detail ? ', ' + d.detail : '')"></button>
            }
          </div>
          @if (active() !== null) {
            <div class="tip" [style.left.%]="((PAD_L + active()! * band() + band() / 2) / W()) * 100" [style.top.%]="(y(data()[active()!].value) / H) * 100">
              <strong>{{ data()[active()!].label }}</strong>
              <span>{{ money(data()[active()!].value) }}</span>
              @if (data()[active()!].detail) { <span class="muted">{{ data()[active()!].detail }}</span> }
            </div>
          }
        </div>
      } @else {
        <ul class="hbars" [attr.aria-label]="title()">
          @for (d of data(); track d.key; let i = $index) {
            <li (mouseenter)="active.set(i)" (mouseleave)="active.set(null)" tabindex="0" (focus)="active.set(i)" (blur)="active.set(null)"
                [attr.aria-label]="d.label + ': ' + money(d.value) + (d.detail ? ', ' + d.detail : '')">
              <span class="hlabel" [title]="d.label">{{ d.label }}</span>
              <span class="htrack"><span class="hbar" [class.dim]="active() !== null && active() !== i" [style.width.%]="(d.value / max()) * 100"></span></span>
              <span class="hvalue">{{ compact(d.value) }}</span>
              @if (active() === i && d.detail) { <span class="hdetail">{{ money(d.value) }} · {{ d.detail }}</span> }
            </li>
          }
        </ul>
      }
    </figure>
  `,
  styles: `
    .viz-root {
      --series-1: #257de0;
      --grid: var(--mat-sys-outline-variant);
      --text-secondary: var(--mat-sys-on-surface-variant);
      margin: 0;
    }
    figcaption { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
    .title { font: var(--mat-sys-title-small); }
    .toggle { transform: scale(0.9); margin-right: -8px; }
    .empty { color: var(--text-secondary); padding: 24px 0; text-align: center; }
    .plot.vertical { position: relative; height: 240px; }
    svg { width: 100%; height: 100%; overflow: visible; }
    .grid { stroke: var(--grid); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .axis { fill: var(--text-secondary); font-size: 11px; font-family: inherit; }
    .bar { fill: var(--series-1); transition: opacity 120ms; }
    .bar.dim, .hbar.dim { opacity: 0.45; }
    .hit { fill: transparent; cursor: default; }
    .focus-row { position: absolute; inset: 0 0 24px 0; pointer-events: none; }
    .focus-target { position: absolute; top: 0; bottom: 0; background: none; border: 0; padding: 0; pointer-events: none; }
    .focus-target:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .tip { position: absolute; transform: translate(-50%, calc(-100% - 8px)); background: var(--mat-sys-inverse-surface); color: var(--mat-sys-inverse-on-surface); padding: 6px 10px; border-radius: 8px; font: var(--mat-sys-body-small); display: flex; flex-direction: column; white-space: nowrap; pointer-events: none; z-index: 2; }
    .tip .muted { opacity: 0.8; }
    .hbars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .hbars li { display: grid; grid-template-columns: minmax(90px, 34%) 1fr 64px; gap: 8px; align-items: center; padding: 2px 0; border-radius: 6px; outline-offset: 2px; }
    .hbars li:focus-visible { outline: 2px solid var(--mat-sys-primary); }
    .hlabel { font: var(--mat-sys-body-small); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .htrack { height: 16px; display: flex; align-items: center; border-left: 1px solid var(--grid); }
    .hbar { display: block; height: 16px; background: var(--series-1); border-radius: 0 4px 4px 0; min-width: 2px; transition: opacity 120ms; }
    .hvalue { font: var(--mat-sys-label-medium); text-align: right; }
    .hdetail { grid-column: 2 / -1; font: var(--mat-sys-body-small); color: var(--text-secondary); }
    .table { width: 100%; border-collapse: collapse; font: var(--mat-sys-body-small); }
    .table th, .table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--grid); }
    .table thead th { color: var(--text-secondary); font-weight: 500; }
    .table th[scope='row'] { font-weight: 400; }
    .num { text-align: right !important; white-space: nowrap; }
  `,
})
export class BarChart {
  readonly title = input.required<string>();
  readonly data = input.required<BarDatum[]>();
  readonly orientation = input<'vertical' | 'horizontal'>('horizontal');
  readonly labelHeader = input('Name');

  /** Real pixel width of the plot, so text and bar widths are never stretched. */
  protected readonly W = signal(640);
  protected readonly H = 240;
  protected readonly PAD_L = 48;
  protected readonly PAD_B = 24;
  private readonly PAD_T = 12;
  private readonly BAR_MAX = 24;

  protected readonly active = signal<number | null>(null);
  private readonly plot = viewChild<ElementRef<HTMLElement>>('plot');
  private readonly observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([e]) => e.contentRect.width && this.W.set(Math.round(e.contentRect.width)));

  constructor() {
    effect(() => {
      const el = this.plot()?.nativeElement;
      this.observer?.disconnect();
      if (el) this.observer?.observe(el);
    });
    inject(DestroyRef).onDestroy(() => this.observer?.disconnect());
  }
  protected readonly showTable = signal(false);
  protected readonly money = formatInr;
  protected readonly compact = compactInr;
  protected readonly hasDetail = computed(() => this.data().some((d) => d.detail));
  protected readonly max = computed(() => Math.max(1, ...this.data().map((d) => d.value)));

  /** "Nice" gridline values: 0 and up to 4 round steps covering the max. */
  protected readonly ticks = computed(() => {
    const max = this.max();
    const raw = max / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
    const out: number[] = [];
    for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
    if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
    return out;
  });
  private readonly top = computed(() => this.ticks()[this.ticks().length - 1]);
  protected readonly band = computed(() => (this.W() - this.PAD_L) / Math.max(1, this.data().length));
  protected readonly ariaSummary = computed(() => {
    const d = this.data();
    const peak = d.reduce((a, b) => (b.value > a.value ? b : a), d[0]);
    return `${this.title()}. ${d.length} bars. Highest: ${peak.label}, ${formatInr(peak.value)}. Use Tab to read each bar, or switch to the table.`;
  });

  protected y(v: number) {
    return this.PAD_T + (1 - v / this.top()) * (this.H - this.PAD_B - this.PAD_T);
  }

  /** Bar path: square at the baseline, 4px rounded corners at the data end. */
  protected vBar(i: number, value: number) {
    const w = Math.min(this.BAR_MAX, this.band() * 0.6);
    const x = this.PAD_L + i * this.band() + (this.band() - w) / 2;
    const base = this.H - this.PAD_B;
    const top = this.y(value);
    const r = Math.min(4, (base - top) / 2, w / 2);
    if (base - top < 1) return `M${x},${base}h${w}`;
    return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${base}Z`;
  }

  /** Thin out x labels so they never collide. */
  protected showXLabel(i: number) {
    const every = Math.ceil(this.data().length / 8);
    return i % every === 0;
  }
}
