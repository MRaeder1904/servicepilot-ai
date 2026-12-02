import { Routes } from '@angular/router';

export default [
  {
    path: '',
    title: 'Wissensbasis · ServicePilot AI',
    loadComponent: () => import('./document-list.page').then((m) => m.DocumentListPage),
  },
  {
    path: ':id',
    title: 'Dokument · ServicePilot AI',
    loadComponent: () => import('./document-detail.page').then((m) => m.DocumentDetailPage),
  },
] satisfies Routes;
