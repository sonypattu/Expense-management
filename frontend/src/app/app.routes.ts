import { Routes } from '@angular/router';
import { Shell } from './layout/shell';
import { ComingSoon } from './pages/coming-soon';

export const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', component: ComingSoon, data: { title: 'Dashboard', milestone: 'M5' } },
      { path: 'claims', component: ComingSoon, data: { title: 'My claims', milestone: 'M3' } },
      { path: 'approvals', component: ComingSoon, data: { title: 'Approvals', milestone: 'M4' } },
      { path: 'reimbursements', component: ComingSoon, data: { title: 'Reimbursements', milestone: 'M5' } },
      { path: 'budgets', component: ComingSoon, data: { title: 'Budgets', milestone: 'M5' } },
      { path: 'reports', component: ComingSoon, data: { title: 'Reports', milestone: 'M5' } },
      { path: 'settings', component: ComingSoon, data: { title: 'Policies and settings', milestone: 'M2–M3' } },
    ],
  },
  { path: '**', redirectTo: '' },
];
