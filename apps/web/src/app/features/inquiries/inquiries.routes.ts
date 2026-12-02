import { Routes } from '@angular/router';
import { unsavedChangesGuard } from '../../core/guards';

export default [
  {
    path: '',
    title: 'Anfragen · ServicePilot AI',
    loadComponent: () => import('./inquiry-list.page').then((m) => m.InquiryListPage),
  },
  {
    path: 'neu',
    title: 'Neue Anfrage · ServicePilot AI',
    loadComponent: () => import('./inquiry-new.page').then((m) => m.InquiryNewPage),
  },
  {
    path: ':id',
    title: 'Anfrage · ServicePilot AI',
    loadComponent: () => import('./workspace/inquiry-workspace.page').then((m) => m.InquiryWorkspacePage),
    canDeactivate: [unsavedChangesGuard],
  },
] satisfies Routes;
