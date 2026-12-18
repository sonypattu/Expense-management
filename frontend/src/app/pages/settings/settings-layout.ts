import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-settings-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatTabsModule],
  template: `
    <h1>Settings</h1>
    <nav mat-tab-nav-bar [tabPanel]="panel" mat-stretch-tabs="false" mat-align-tabs="start" aria-label="Settings sections">
      @for (t of tabs(); track t.path) {
        <a mat-tab-link [routerLink]="t.path" routerLinkActive #rla="routerLinkActive" [active]="rla.isActive">{{ t.label }}</a>
      }
    </nav>
    <mat-tab-nav-panel #panel>
      <div class="panel"><router-outlet /></div>
    </mat-tab-nav-panel>
  `,
  styles: `
    h1 { font: var(--mat-sys-headline-medium); margin: 0 0 8px; }
    .panel { padding-top: 24px; }
  `,
})
export class SettingsLayout {
  private readonly auth = inject(AuthService);
  protected readonly tabs = computed(() => [
    ...(this.auth.hasRole('admin')
      ? [
          { path: 'users', label: 'Users' },
          { path: 'departments', label: 'Departments' },
        ]
      : []),
    { path: 'policies', label: 'Categories and policies' },
  ]);
}
