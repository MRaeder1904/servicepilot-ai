import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { toApiError } from '../../core/http';
import { InquirySample } from '../../core/models';

@Component({
  selector: 'app-inquiry-new-page',
  imports: [ReactiveFormsModule, RouterLink, MatFormFieldModule, MatInputModule, MatSelectModule, MatButtonModule, MatIconModule, MatProgressBarModule],
  template: `
    <div class="page narrow">
      <header class="page-header">
        <div>
          <a routerLink="/anfragen" class="back"><span aria-hidden="true">←</span> Zurück zu den Anfragen</a>
          <h1>Neue Kundenanfrage</h1>
          <p class="subtitle">Die Anfrage wird gespeichert. Die KI-Analyse starten Sie anschließend ausdrücklich.</p>
        </div>
      </header>

      <section class="card card-pad sample-box" aria-labelledby="sample-title">
        <h2 id="sample-title" class="section-title">Vorbereitete Demo-Anfrage verwenden</h2>
        <mat-form-field class="full-width">
          <mat-label>Demo-Anfrage auswählen (fiktive Daten)</mat-label>
          <mat-select (selectionChange)="applySample($event.value)" [value]="selectedSample()">
            @for (s of samples(); track s.key) {
              <mat-option [value]="s">{{ s.subject }}</mat-option>
            } @empty {
              <mat-option disabled>Keine Demo-Anfragen vorhanden</mat-option>
            }
          </mat-select>
          <mat-hint>Füllt das Formular aus – Sie können die Angaben vor dem Speichern anpassen.</mat-hint>
        </mat-form-field>
      </section>

      <form class="card" [formGroup]="form" (ngSubmit)="save(false)" novalidate>
        @if (saving()) { <mat-progress-bar mode="indeterminate" aria-label="Wird gespeichert" /> }
        <div class="card-pad grid">
          @if (error()) {
            <div class="callout danger span-2" role="alert"><mat-icon>error</mat-icon><p>{{ error() }}</p></div>
          }
          <mat-form-field class="span-2">
            <mat-label>Betreff</mat-label>
            <input matInput formControlName="subject" maxlength="200" required />
            @if (form.controls.subject.hasError('required')) { <mat-error>Bitte einen Betreff angeben.</mat-error> }
            @if (form.controls.subject.hasError('minlength')) { <mat-error>Mindestens 3 Zeichen.</mat-error> }
          </mat-form-field>
          <mat-form-field class="span-2">
            <mat-label>Nachricht der Kundin / des Kunden</mat-label>
            <textarea matInput formControlName="message" rows="8" maxlength="8000" required></textarea>
            <mat-hint align="end">{{ form.controls.message.value.length }} / 8000</mat-hint>
            @if (form.controls.message.hasError('required')) { <mat-error>Bitte die Nachricht eingeben.</mat-error> }
            @if (form.controls.message.hasError('minlength')) { <mat-error>Mindestens 10 Zeichen.</mat-error> }
          </mat-form-field>
          <mat-form-field>
            <mat-label>Name (optional, fiktiv)</mat-label>
            <input matInput formControlName="customerName" maxlength="120" />
          </mat-form-field>
          <span></span>
          <mat-form-field>
            <mat-label>Gebäude (optional)</mat-label>
            <input matInput formControlName="building" maxlength="120" placeholder="z. B. Lindenstraße 12" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Wohnung (optional)</mat-label>
            <input matInput formControlName="unit" maxlength="60" placeholder="z. B. 2. OG links" />
          </mat-form-field>
        </div>
        <div class="form-actions">
          <a mat-button routerLink="/anfragen">Abbrechen</a>
          <button mat-stroked-button type="submit" [disabled]="saving()">Speichern</button>
          <button mat-flat-button type="button" (click)="save(true)" [disabled]="saving()">
            <mat-icon>auto_awesome</mat-icon> Speichern und Analyse starten
          </button>
        </div>
      </form>
    </div>
  `,
  styles: `
    .narrow { max-width: 900px; }
    .back { display: inline-block; margin-bottom: 8px; text-decoration: none; font-size: 0.9rem; }
    .sample-box { margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; }
    .span-2 { grid-column: span 2; }
    @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } .span-2 { grid-column: auto; } }
    .form-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; padding: 12px 20px 20px; }
  `,
})
export class InquiryNewPage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly samples = toSignal(this.api.samples().pipe(catchError(() => of<InquirySample[]>([]))), { initialValue: [] });
  protected readonly selectedSample = signal<InquirySample | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = this.fb.group({
    subject: this.fb.control('', [Validators.required, Validators.minLength(3), Validators.maxLength(200)]),
    message: this.fb.control('', [Validators.required, Validators.minLength(10), Validators.maxLength(8000)]),
    customerName: this.fb.control(''),
    building: this.fb.control(''),
    unit: this.fb.control(''),
    sampleKey: this.fb.control<string>(''),
  });

  protected applySample(sample: InquirySample): void {
    this.selectedSample.set(sample);
    this.form.setValue({
      subject: sample.subject,
      message: sample.message,
      customerName: sample.customerName ?? '',
      building: sample.building ?? '',
      unit: sample.unit ?? '',
      sampleKey: sample.key,
    });
  }

  protected save(analyze: boolean): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.error.set(null);
    this.api
      .createInquiry({
        subject: v.subject.trim(),
        message: v.message.trim(),
        customerName: v.customerName.trim() || null,
        building: v.building.trim() || null,
        unit: v.unit.trim() || null,
        sampleKey: v.sampleKey || null,
      })
      .subscribe({
        next: (inquiry) => {
          void this.router.navigate(['/anfragen', inquiry.id], analyze ? { queryParams: { analysieren: 1 } } : {});
        },
        error: (err) => {
          this.saving.set(false);
          this.error.set(toApiError(err).message);
        },
      });
  }
}
