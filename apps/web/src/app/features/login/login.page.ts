import { Component, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { toApiError } from '../../core/http';

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatIconModule, MatProgressBarModule],
  template: `
    <main class="login" id="main">
      <section class="intro" aria-hidden="false">
        <div class="logo" aria-hidden="true">SP</div>
        <h1>ServicePilot <span>AI</span></h1>
        <p>
          KI-Support-Copilot für die fiktive Musterhaus Immobilienverwaltung: Anfragen analysieren,
          passende Informationen finden und belegte Antwortentwürfe zur Freigabe vorbereiten.
        </p>
        <ul>
          <li><mat-icon aria-hidden="true">travel_explore</mat-icon> Antworten mit nachvollziehbaren Quellen</li>
          <li><mat-icon aria-hidden="true">fact_check</mat-icon> Menschliche Prüfung und Freigabe</li>
          <li><mat-icon aria-hidden="true">monitoring</mat-icon> Systematische Qualitätsmessung</li>
        </ul>
      </section>

      <section class="card form-card" aria-labelledby="login-title">
        @if (busy()) {
          <mat-progress-bar mode="indeterminate" aria-label="Anmeldung läuft" />
        }
        <div class="card-pad">
          <h2 id="login-title">Anmelden</h2>
          @if (abgelaufen()) {
            <div class="callout info" role="status">
              <mat-icon aria-hidden="true">schedule</mat-icon>
              <p>Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.</p>
            </div>
          }
          @if (error()) {
            <div class="callout danger" role="alert">
              <mat-icon aria-hidden="true">error</mat-icon>
              <p>{{ error() }}</p>
            </div>
          }
          <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
            <mat-form-field class="full-width">
              <mat-label>E-Mail-Adresse</mat-label>
              <input matInput type="email" formControlName="email" autocomplete="username" required />
              @if (form.controls.email.hasError('email')) {
                <mat-error>Bitte eine gültige E-Mail-Adresse eingeben.</mat-error>
              }
            </mat-form-field>
            <mat-form-field class="full-width">
              <mat-label>Passwort</mat-label>
              <input matInput [type]="showPassword() ? 'text' : 'password'" formControlName="password" autocomplete="current-password" required />
              <button mat-icon-button matSuffix type="button" (click)="showPassword.set(!showPassword())"
                [attr.aria-label]="showPassword() ? 'Passwort verbergen' : 'Passwort anzeigen'">
                <mat-icon>{{ showPassword() ? 'visibility_off' : 'visibility' }}</mat-icon>
              </button>
            </mat-form-field>
            <button mat-flat-button class="full-width submit" type="submit" [disabled]="busy()">Anmelden</button>
          </form>

          @if (auth.systemInfo()?.demoAccountsEnabled) {
            <div class="demo">
              <h3><mat-icon aria-hidden="true">science</mat-icon> Demo-Zugänge (nur Demobetrieb)</h3>
              <div class="demo-accounts">
                @for (acc of auth.systemInfo()!.demoAccounts; track acc.email) {
                  <button mat-stroked-button type="button" (click)="useDemo(acc.email)">
                    {{ acc.role === 'ADMIN' ? 'Administration' : 'Support' }}
                    <span class="muted mono">{{ acc.email }}</span>
                  </button>
                }
              </div>
              <p class="muted small">Die Passwörter stehen in der README bzw. in Ihrer <span class="mono">.env</span>.</p>
            </div>
          }
        </div>
      </section>
    </main>
  `,
  styles: `
    .login {
      min-height: 100%; display: grid; grid-template-columns: minmax(0, 1fr) minmax(340px, 440px);
      gap: 48px; align-items: center; padding: 48px clamp(16px, 6vw, 96px); box-sizing: border-box;
      background: radial-gradient(1200px 600px at 0% 0%, #dbe5f4 0%, transparent 60%), var(--sp-bg);
    }
    @media (max-width: 900px) { .login { grid-template-columns: 1fr; gap: 24px; } .intro ul { display: none; } }
    .logo { width: 48px; height: 48px; border-radius: 12px; display: grid; place-items: center; color: #fff; font-weight: 700;
      background: linear-gradient(135deg, #3b6fc4, #14305a); }
    h1 { font-size: clamp(1.8rem, 3vw, 2.4rem); margin: 16px 0 8px; color: var(--sp-navy-950); letter-spacing: -0.02em; }
    h1 span { color: var(--sp-navy-700); }
    .intro p { max-width: 520px; line-height: 1.6; color: var(--sp-text-muted); }
    .intro ul { list-style: none; padding: 0; margin: 24px 0 0; display: grid; gap: 12px; }
    .intro li { display: flex; gap: 10px; align-items: center; color: var(--sp-navy-900); font-weight: 500; }
    .intro li .mat-icon { color: var(--sp-navy-700); }
    .form-card { overflow: hidden; }
    h2 { margin: 0 0 16px; font-size: 1.25rem; }
    form { display: grid; gap: 12px; margin-top: 12px; }
    .submit { height: 44px; }
    .callout { margin-bottom: 8px; }
    .demo { margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--sp-border); }
    .demo h3 { display: flex; align-items: center; gap: 6px; font-size: 0.9rem; margin: 0 0 10px; color: var(--sp-demo); }
    .demo-accounts { display: grid; gap: 8px; }
    .demo-accounts button { justify-content: flex-start; height: auto; padding: 8px 12px; text-align: left; }
    .demo-accounts .muted { margin-left: 8px; }
    .small { font-size: 0.8rem; margin: 10px 0 0; }
  `,
})
export class LoginPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly fb = inject(NonNullableFormBuilder);

  /** Query parameters (bound via withComponentInputBinding). */
  readonly ziel = input<string>();
  readonly abgelaufen = input<string>();

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly showPassword = signal(false);

  protected readonly form = this.fb.group({
    email: this.fb.control('', [Validators.required, Validators.email]),
    password: this.fb.control('', [Validators.required]),
  });

  protected useDemo(email: string): void {
    this.form.patchValue({ email });
    document.querySelector<HTMLInputElement>('input[formcontrolname="password"]')?.focus();
  }

  protected async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const { email, password } = this.form.getRawValue();
      await this.auth.login(email, password);
      const target = this.ziel();
      await this.router.navigateByUrl(target && target.startsWith('/') && !target.startsWith('//') ? target : '/anfragen');
    } catch (err) {
      this.error.set(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }
}
