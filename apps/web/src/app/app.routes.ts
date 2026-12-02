import { Routes } from '@angular/router';
import { authGuard, roleGuard } from './core/guards';
import { ShellComponent } from './layout/shell.component';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Anmelden · ServicePilot AI',
    loadComponent: () => import('./features/login/login.page').then((m) => m.LoginPage),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'anfragen' },
      { path: 'anfragen', loadChildren: () => import('./features/inquiries/inquiries.routes') },
      {
        path: 'wissensbasis',
        canActivate: [roleGuard('ADMIN')],
        loadChildren: () => import('./features/knowledge/knowledge.routes'),
      },
      {
        path: 'auswertung',
        canActivate: [roleGuard('ADMIN')],
        loadChildren: () => import('./features/evaluation/evaluation.routes'),
      },
      {
        path: 'einstellungen',
        title: 'Einstellungen · ServicePilot AI',
        canActivate: [roleGuard('ADMIN')],
        loadComponent: () => import('./features/settings/settings.page').then((m) => m.SettingsPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
