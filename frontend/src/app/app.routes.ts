import { Routes } from '@angular/router';
import { Shell } from './layout/shell';
import { ComingSoon } from './pages/coming-soon';

export const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', component: ComingSoon, data: { title: 'Dashboard', milestone: 'M4' } },
      { path: 'transactions', component: ComingSoon, data: { title: 'Transactions', milestone: 'M3' } },
      { path: 'budgets', component: ComingSoon, data: { title: 'Budgets', milestone: 'M4' } },
      { path: 'categories', component: ComingSoon, data: { title: 'Categories', milestone: 'M3' } },
      { path: 'import', component: ComingSoon, data: { title: 'Import', milestone: 'M5' } },
    ],
  },
  { path: '**', redirectTo: '' },
];
