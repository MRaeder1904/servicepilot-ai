import { Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { toApiError } from '../../core/http';
import { KNOWLEDGE_CATEGORY_LABELS } from '../../core/labels';
import { KnowledgeCategory } from '../../core/models';

export interface UploadDialogData {
  /** When set, a new version of this document is uploaded instead of a new document. */
  documentId?: string;
  documentTitle?: string;
}

const ACCEPT = ['.pdf', '.txt', '.md', '.markdown'];

@Component({
  selector: 'app-upload-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatButtonModule, MatIconModule, MatProgressBarModule],
  template: `
    <h2 mat-dialog-title>{{ data.documentId ? 'Neue Version bereitstellen' : 'Wissensdokument hochladen' }}</h2>
    <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <mat-dialog-content>
        @if (data.documentId) {
          <p class="muted">Neue Version für „{{ data.documentTitle }}“. Die bisherige Version bleibt durchsuchbar, bis die neue erfolgreich verarbeitet ist.</p>
        }
        @if (error()) {
          <div class="callout danger" role="alert"><mat-icon>error</mat-icon><p>{{ error() }}</p></div>
        }
        <div class="drop" [class.over]="dragOver()" (dragover)="$event.preventDefault(); dragOver.set(true)"
          (dragleave)="dragOver.set(false)" (drop)="onDrop($event)">
          <mat-icon aria-hidden="true">upload_file</mat-icon>
          <p>
            @if (file(); as f) {
              <strong>{{ f.name }}</strong> <span class="muted">({{ (f.size / 1024).toFixed(0) }} KB)</span>
            } @else {
              Datei hierher ziehen oder auswählen
            }
          </p>
          <button mat-stroked-button type="button" (click)="input.click()">Datei auswählen</button>
          <input #input type="file" hidden [accept]="accept" (change)="onFile($any($event.target).files)" aria-label="Datei auswählen" />
          <p class="muted small">PDF (mit Textebene), TXT oder Markdown · max. {{ maxMb }} MB</p>
        </div>
        @if (!data.documentId) {
          <mat-form-field class="full-width">
            <mat-label>Titel</mat-label>
            <input matInput formControlName="title" required maxlength="160" />
            @if (form.controls.title.invalid) { <mat-error>Bitte einen Titel (mind. 3 Zeichen) angeben.</mat-error> }
          </mat-form-field>
          <mat-form-field class="full-width">
            <mat-label>Beschreibung</mat-label>
            <textarea matInput formControlName="description" rows="2" maxlength="1000"></textarea>
          </mat-form-field>
          <mat-form-field class="full-width">
            <mat-label>Kategorie</mat-label>
            <mat-select formControlName="category" required>
              @for (c of categories; track c[0]) { <mat-option [value]="c[0]">{{ c[1] }}</mat-option> }
            </mat-select>
          </mat-form-field>
        }
      </mat-dialog-content>
      @if (busy()) { <mat-progress-bar mode="indeterminate" aria-label="Upload läuft" /> }
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Abbrechen</button>
        <button mat-flat-button type="submit" [disabled]="busy()">Hochladen</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .drop { border: 2px dashed var(--sp-border-strong); border-radius: var(--sp-radius); padding: 20px; text-align: center; margin-bottom: 16px; }
    .drop.over { border-color: var(--sp-navy-700); background: var(--sp-navy-50); }
    .drop .mat-icon { font-size: 32px; width: 32px; height: 32px; color: var(--sp-navy-700); }
    .small { font-size: 0.8rem; margin-bottom: 0; }
    .callout { margin-bottom: 12px; }
  `,
})
export class UploadDialogComponent {
  protected readonly data = inject<UploadDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<UploadDialogComponent>);
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly accept = ACCEPT.join(',');
  protected readonly maxBytes = this.auth.systemInfo()?.uploadMaxBytes ?? 10 * 1024 * 1024;
  protected readonly maxMb = Math.round(this.maxBytes / 1024 / 1024);
  protected readonly categories = Object.entries(KNOWLEDGE_CATEGORY_LABELS) as [KnowledgeCategory, string][];
  protected readonly file = signal<File | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly dragOver = signal(false);

  protected readonly form = this.fb.group({
    title: this.fb.control('', [Validators.required, Validators.minLength(3)]),
    description: this.fb.control(''),
    category: this.fb.control<KnowledgeCategory>('ALLGEMEIN', [Validators.required]),
  });

  constructor() {
    if (this.data.documentId) this.form.disable();
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    this.onFile(event.dataTransfer?.files ?? null);
  }

  protected onFile(files: FileList | null): void {
    const f = files?.[0];
    if (!f) return;
    this.error.set(null);
    const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
    if (!ACCEPT.includes(ext)) {
      this.error.set('Nicht unterstützter Dateityp. Erlaubt sind PDF, TXT und Markdown.');
      return;
    }
    if (f.size > this.maxBytes) {
      this.error.set(`Die Datei ist größer als ${this.maxMb} MB.`);
      return;
    }
    this.file.set(f);
    if (!this.data.documentId && !this.form.controls.title.value) {
      this.form.controls.title.setValue(f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
    }
  }

  protected submit(): void {
    const file = this.file();
    if (!file) {
      this.error.set('Bitte eine Datei auswählen.');
      return;
    }
    if (!this.data.documentId && this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    const v = this.form.getRawValue();
    const request = this.data.documentId
      ? this.api.uploadVersion(this.data.documentId, file)
      : this.api.uploadDocument(file, { title: v.title.trim(), description: v.description.trim(), category: v.category });
    request.subscribe({
      next: (res) => this.ref.close(res ?? true),
      error: (err) => {
        this.busy.set(false);
        this.error.set(toApiError(err).message);
      },
    });
  }
}
