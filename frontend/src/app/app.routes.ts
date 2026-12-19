import { Routes } from '@angular/router';
import { Shell } from './layout/shell';
import { ComingSoon } from './pages/coming-soon';
import { Dashboard } from './pages/dashboard';
import { authGuard, guestGuard, roleGuard } from './core/guards';

export const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./pages/auth/login').then((m) => m.Login), title: 'Sign in' },
  { path: 'signup', canActivate: [guestGuard], loadComponent: () => import('./pages/auth/signup').then((m) => m.Signup), title: 'Create account' },
  { path: 'accept-invite', loadComponent: () => import('./pages/auth/accept-invite').then((m) => m.AcceptInvite), title: 'Join your team' },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    canActivateChild: [roleGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', component: Dashboard, title: 'Dashboard' },
      { path: 'claims', loadComponent: () => import('./pages/claims/claims-list').then((m) => m.ClaimsList), title: 'My claims' },
      { path: 'claims/new', loadComponent: () => import('./pages/claims/claim-page').then((m) => m.ClaimPage), title: 'New claim' },
      { path: 'claims/:id', loadComponent: () => import('./pages/claims/claim-page').then((m) => m.ClaimPage), title: 'Claim' },
      { path: 'approvals', data: { roles: ['manager', 'finance'] }, loadComponent: () => import('./pages/approvals/approvals-page').then((m) => m.ApprovalsPage), title: 'Approvals' },
      { path: 'reimbursements', component: ComingSoon, data: { title: 'Reimbursements', milestone: 'M5', roles: ['finance'] }, title: 'Reimbursements' },
      { path: 'budgets', component: ComingSoon, data: { title: 'Budgets', milestone: 'M5', roles: ['manager', 'finance'] }, title: 'Budgets' },
      { path: 'reports', component: ComingSoon, data: { title: 'Reports', milestone: 'M5', roles: ['manager', 'finance'] }, title: 'Reports' },
      {
        path: 'settings',
        data: { roles: ['admin', 'finance'] },
        loadChildren: () => import('./pages/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
