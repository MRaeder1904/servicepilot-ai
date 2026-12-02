import { Routes } from '@angular/router';

export default [
  {
    path: '',
    title: 'Auswertung · ServicePilot AI',
    loadComponent: () => import('./evaluation-list.page').then((m) => m.EvaluationListPage),
  },
  {
    path: ':id',
    title: 'Evaluationslauf · ServicePilot AI',
    loadComponent: () => import('./evaluation-run.page').then((m) => m.EvaluationRunPage),
  },
] satisfies Routes;
