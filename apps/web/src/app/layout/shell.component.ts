import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatSidenav, MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from '../core/auth.service';

interface NavItem {
  path: string;
  label: string;
  icon: string;
  adminOnly: boolean;
}

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatSidenavModule,
    MatToolbarModule,
    MatListModule,
    MatIconModule,
    MatButtonModule,
    MatMenuModule,
    MatTooltipModule,
  ],
  template: `
    <a class="skip-link" href="#main">Zum Inhalt springen</a>
    <mat-sidenav-container class="container">
      <mat-sidenav
        #sidenav
        [mode]="isWide() ? 'side' : 'over'"
        [opened]="isWide()"
        class="sidenav"
        [attr.aria-label]="'Hauptnavigation'"
      >
        <div class="brand">
          <span class="logo" aria-hidden="true">SP</span>
          <div>
            <div class="brand-name">ServicePilot <span>AI</span></div>
            <div class="brand-sub">Musterhaus Immobilienverwaltung</div>
          </div>
        </div>
        <nav>
          <mat-nav-list>
            @for (item of visibleNav(); track item.path) {
              <a
                mat-list-item
                [routerLink]="item.path"
                routerLinkActive="active"
                #rla="routerLinkActive"
                [activated]="rla.isActive"
                [attr.aria-current]="rla.isActive ? 'page' : null"
                (click)="!isWide() && sidenav.close()"
              >
                <mat-icon matListItemIcon>{{ item.icon }}</mat-icon>
                <span matListItemTitle>{{ item.label }}</span>
              </a>
            }
          </mat-nav-list>
        </nav>
        <div class="mode-box" [class.demo]="auth.isDemoMode()">
          @if (auth.isDemoMode()) {
            <mat-icon aria-hidden="true">science</mat-icon>
            <div>
              <strong>Demomodus</strong>
              <span>Regelbasierte Simulation – keine KI-Antworten</span>
            </div>
          } @else {
            <mat-icon aria-hidden="true">auto_awesome</mat-icon>
            <div>
              <strong>KI-Modus</strong>
              <span>Antworten werden mit {{ auth.systemInfo()?.aiProvider ?? 'externer KI' }} erzeugt</span>
            </div>
          }
        </div>
      </mat-sidenav>

      <mat-sidenav-content>
        <mat-toolbar class="toolbar">
          @if (!isWide()) {
            <button mat-icon-button (click)="sidenav.toggle()" aria-label="Navigation öffnen">
              <mat-icon>menu</mat-icon>
            </button>
          }
          <span class="toolbar-title">{{ currentSection() }}</span>
          <span class="spacer"></span>
          @if (auth.isDemoMode()) {
            <span class="chip demo" matTooltip="Alle Analysen sind regelbasiert simuliert. Es werden keine externen KI-Dienste aufgerufen.">
              <mat-icon aria-hidden="true">science</mat-icon> Demomodus
            </span>
          } @else {
            <span class="chip info"><mat-icon aria-hidden="true">auto_awesome</mat-icon> KI-Modus</span>
          }
          <button mat-button [matMenuTriggerFor]="userMenu" class="user-button" aria-label="Benutzermenü">
            <mat-icon>account_circle</mat-icon>
            <span class="user-name">{{ auth.user()?.displayName }}</span>
          </button>
          <mat-menu #userMenu="matMenu">
            <div class="menu-user">
              <div>{{ auth.user()?.email }}</div>
              <div class="muted">Rolle: {{ auth.user()?.role === 'ADMIN' ? 'Administration' : 'Support' }}</div>
            </div>
            <button mat-menu-item (click)="logout()">
              <mat-icon>logout</mat-icon>
              <span>Abmelden</span>
            </button>
          </mat-menu>
        </mat-toolbar>
        <main id="main" tabindex="-1">
          <router-outlet />
        </main>
      </mat-sidenav-content>
    </mat-sidenav-container>
  `,
  styles: `
    :host { display: block; height: 100%; }
    .container { height: 100%; background: var(--sp-bg); }
    .sidenav {
      width: 260px;
      background: var(--sp-navy-900);
      color: #dfe7f3;
      border-right: none;
      display: flex;
      flex-direction: column;
    }
    .sidenav ::ng-deep .mat-drawer-inner-container { display: flex; flex-direction: column; }
    .brand { display: flex; gap: 12px; align-items: center; padding: 20px 18px 16px; }
    .logo {
      width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center;
      background: linear-gradient(135deg, #3b6fc4, #1d4078); color: #fff; font-weight: 700;
    }
    .brand-name { font-weight: 700; color: #fff; letter-spacing: -0.01em; }
    .brand-name span { color: #9fc0f2; }
    .brand-sub { font-size: 0.75rem; color: #9fb0c8; }
    nav { flex: 1 1 auto; }
    mat-nav-list a {
      --mat-list-list-item-label-text-color: #dfe7f3;
      --mat-list-list-item-leading-icon-color: #9fb0c8;
      --mat-list-list-item-hover-label-text-color: #fff;
      --mat-list-list-item-focus-label-text-color: #fff;
      margin: 2px 10px; border-radius: 10px; width: auto;
    }
    mat-nav-list a.active {
      background: rgba(159, 192, 242, 0.16);
      --mat-list-list-item-label-text-color: #fff;
      --mat-list-list-item-leading-icon-color: #cfe0fb;
    }
    .mode-box {
      margin: 12px; padding: 12px; border-radius: 10px; display: flex; gap: 10px;
      background: rgba(255, 255, 255, 0.06); font-size: 0.8rem; line-height: 1.35;
    }
    .mode-box strong { display: block; color: #fff; }
    .mode-box span { color: #b9c7dc; }
    .mode-box.demo { background: rgba(167, 121, 230, 0.18); }
    .toolbar {
      position: sticky; top: 0; z-index: 5; background: rgba(255, 255, 255, 0.92);
      backdrop-filter: blur(6px); border-bottom: 1px solid var(--sp-border); gap: 8px;
    }
    .toolbar-title { font-size: 1rem; font-weight: 600; color: var(--sp-navy-900); }
    .user-name { margin-left: 6px; }
    @media (max-width: 600px) { .user-name { display: none; } }
    .menu-user { padding: 8px 16px 12px; font-size: 0.85rem; border-bottom: 1px solid var(--sp-border); margin-bottom: 4px; }
    main:focus { outline: none; }
  `,
})
export class ShellComponent {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly sidenav = viewChild.required<MatSidenav>('sidenav');

  private readonly nav: NavItem[] = [
    { path: '/anfragen', label: 'Anfragen', icon: 'inbox', adminOnly: false },
    { path: '/wissensbasis', label: 'Wissensbasis', icon: 'library_books', adminOnly: true },
    { path: '/auswertung', label: 'Auswertung', icon: 'monitoring', adminOnly: true },
    { path: '/einstellungen', label: 'Einstellungen', icon: 'settings', adminOnly: true },
  ];

  protected readonly visibleNav = computed(() => this.nav.filter((n) => !n.adminOnly || this.auth.isAdmin()));

  protected readonly isWide = toSignal(
    inject(BreakpointObserver)
      .observe('(min-width: 1024px)')
      .pipe(map((s) => s.matches)),
    { initialValue: true },
  );

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  protected readonly currentSection = computed(() => {
    const url = this.url();
    return this.nav.find((n) => url.startsWith(n.path))?.label ?? '';
  });

  protected readonly loggingOut = signal(false);

  async logout(): Promise<void> {
    this.loggingOut.set(true);
    await this.auth.logout();
    await this.router.navigate(['/login']);
  }
}
