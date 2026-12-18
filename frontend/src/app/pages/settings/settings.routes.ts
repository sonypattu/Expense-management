import { Routes } from '@angular/router';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { roleGuard } from '../../core/guards';
import { ComingSoon } from '../coming-soon';
import { SettingsLayout } from './settings-layout';

export const SETTINGS_ROUTES: Routes = [
  {
    path: '',
    component: SettingsLayout,
    canActivateChild: [roleGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: () => (inject(AuthService).hasRole('admin') ? 'users' : inject(Router).parseUrl('/settings/policies')),
      },
      { path: 'users', data: { roles: ['admin'] }, loadComponent: () => import('./users-page').then((m) => m.UsersPage), title: 'Users' },
      { path: 'departments', data: { roles: ['admin'] }, loadComponent: () => import('./departments-page').then((m) => m.DepartmentsPage), title: 'Departments' },
      { path: 'policies', component: ComingSoon, data: { title: 'Categories and policies', milestone: 'M3' }, title: 'Policies' },
    ],
  },
];
