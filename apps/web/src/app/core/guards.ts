import { inject } from '@angular/core';
import { CanActivateFn, CanDeactivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { Role } from './models';

/** UX guard only – every permission is enforced by the backend as well. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  if (auth.user()) return true;
  return inject(Router).createUrlTree(['/login'], { queryParams: { ziel: state.url } });
};

export const roleGuard =
  (role: Role): CanActivateFn =>
  () => {
    const auth = inject(AuthService);
    if (auth.user()?.role === role) return true;
    return inject(Router).createUrlTree(['/anfragen']);
  };

export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
}

export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (component) =>
  !component.hasUnsavedChanges() ||
  confirm('Es gibt ungespeicherte Änderungen am Antwortentwurf. Seite trotzdem verlassen?');
