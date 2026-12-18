import { Component, input } from '@angular/core';
import { MatCardModule } from '@angular/material/card';

/** Placeholder for screens built in later milestones (title and milestone come from route data). */
@Component({
  selector: 'app-coming-soon',
  imports: [MatCardModule],
  template: `
    <h1>{{ title() }}</h1>
    <mat-card appearance="outlined">
      <mat-card-content>This screen is built in milestone {{ milestone() }}.</mat-card-content>
    </mat-card>
  `,
  styles: `h1 { font: var(--mat-sys-headline-medium); margin: 0 0 16px; }`,
})
export class ComingSoon {
  readonly title = input.required<string>();
  readonly milestone = input.required<string>();
}
