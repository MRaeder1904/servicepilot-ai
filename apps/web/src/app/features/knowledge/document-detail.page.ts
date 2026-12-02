import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { EMPTY, expand, Subject, switchMap, timer } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { toApiError } from '../../core/http';
import { KNOWLEDGE_CATEGORY_LABELS } from '../../core/labels';
import { DocumentDetail, KnowledgeCategory } from '../../core/models';
import { NotifyService } from '../../core/notify.service';
import { confirmAction } from '../../shared/confirm-dialog.component';
import { VersionStatusChip } from '../../shared/ui';
import { UploadDialogComponent } from './upload-dialog.component';

const busy = (d: DocumentDetail) => d.versions.some((v) => v.status === 'PENDING' || v.status === 'PROCESSING');

@Component({
  selector: 'app-document-detail-page',
  imports: [DatePipe, DecimalPipe, RouterLink, ReactiveFormsModule, MatTableModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatProgressBarModule, VersionStatusChip],
  template: `
    <div class="page">
      @if (error()) {
        <div class="callout danger" role="alert"><mat-icon>error</mat-icon><p>{{ error() }}</p></div>
      }
      @if (doc(); as d) {
        <header class="page-header">
          <div>
            <a routerLink="/wissensbasis" class="back"><span aria-hidden="true">←</span> Wissensbasis</a>
            <h1>{{ d.title }}</h1>
            <div class="row">
              <span class="chip" [class.success]="d.status === 'ACTIVE'" [class.neutral]="d.status === 'ARCHIVED'">{{ d.status === 'ACTIVE' ? 'Aktiv' : 'Archiviert' }}</span>
              <span class="muted mono">{{ d.key }}</span>
            </div>
          </div>
          <div class="actions">
            <button mat-stroked-button (click)="newVersion(d)"><mat-icon>upload</mat-icon> Neue Version</button>
            @if (d.status === 'ACTIVE') {
              <button mat-stroked-button (click)="setStatus(d, 'archive')"><mat-icon>archive</mat-icon> Archivieren</button>
            } @else {
              <button mat-flat-button (click)="setStatus(d, 'activate')"><mat-icon>unarchive</mat-icon> Aktivieren</button>
            }
          </div>
        </header>

        @if (d.status === 'ARCHIVED') {
          <div class="callout warning"><mat-icon>archive</mat-icon><p>Archivierte Dokumente werden bei der Suche nicht berücksichtigt.</p></div>
        } @else if (!d.activeVersionId) {
          <div class="callout info"><mat-icon>hourglass_top</mat-icon><p>Noch keine Version erfolgreich verarbeitet – das Dokument ist noch nicht durchsuchbar.</p></div>
        }

        <div class="grid">
          <section class="card card-pad">
            <h2 class="section-title">Angaben</h2>
            <form [formGroup]="form" (ngSubmit)="saveMeta(d)" novalidate>
              <mat-form-field class="full-width"><mat-label>Titel</mat-label><input matInput formControlName="title" required /></mat-form-field>
              <mat-form-field class="full-width"><mat-label>Beschreibung</mat-label><textarea matInput formControlName="description" rows="3"></textarea></mat-form-field>
              <mat-form-field class="full-width">
                <mat-label>Kategorie</mat-label>
                <mat-select formControlName="category">
                  @for (c of categories; track c[0]) { <mat-option [value]="c[0]">{{ c[1] }}</mat-option> }
                </mat-select>
              </mat-form-field>
              <button mat-flat-button type="submit" [disabled]="form.pristine || form.invalid">Speichern</button>
            </form>
          </section>

          <section class="card">
            <div class="card-pad"><h2 class="section-title">Versionen und Verarbeitung</h2></div>
            @if (busy(d)) { <mat-progress-bar mode="indeterminate" aria-label="Verarbeitung läuft" /> }
            <div class="table-wrap">
              <table mat-table [dataSource]="d.versions" aria-label="Dokumentversionen">
                <ng-container matColumnDef="version">
                  <th mat-header-cell *matHeaderCellDef>Version</th>
                  <td mat-cell *matCellDef="let v">
                    v{{ v.versionNumber }}
                    @if (v.isActive) { <span class="chip success">durchsuchbar</span> }
                  </td>
                </ng-container>
                <ng-container matColumnDef="file">
                  <th mat-header-cell *matHeaderCellDef>Datei</th>
                  <td mat-cell *matCellDef="let v">
                    <a [href]="v.downloadUrl" target="_blank" rel="noopener">{{ v.fileName }}</a>
                    <div class="muted small">{{ v.fileSize / 1024 | number: '1.0-0' }} KB · {{ v.createdAt | date: 'dd.MM.yyyy, HH:mm' }}</div>
                  </td>
                </ng-container>
                <ng-container matColumnDef="status">
                  <th mat-header-cell *matHeaderCellDef>Status</th>
                  <td mat-cell *matCellDef="let v">
                    <app-version-status [status]="v.status" />
                    @if (v.status === 'FAILED') {
                      <div class="error small" role="alert">{{ v.errorMessage }}</div>
                      <div class="muted small">Fehlercode {{ v.errorCode }} · Versuche: {{ v.attempts }}</div>
                    }
                  </td>
                </ng-container>
                <ng-container matColumnDef="result">
                  <th mat-header-cell *matHeaderCellDef>Ergebnis</th>
                  <td mat-cell *matCellDef="let v">
                    @if (v.status === 'READY') {
                      {{ v.chunkCount }} Abschnitte{{ v.pageCount ? ' · ' + v.pageCount + ' Seiten' : '' }}
                      <div class="muted small">{{ v.preprocessingVersion }}</div>
                    } @else { <span class="muted">–</span> }
                  </td>
                </ng-container>
                <ng-container matColumnDef="actions">
                  <th mat-header-cell *matHeaderCellDef><span class="visually-hidden">Aktionen</span></th>
                  <td mat-cell *matCellDef="let v">
                    @if (v.status === 'FAILED') {
                      <button mat-stroked-button (click)="reprocess(d, v.id)"><mat-icon>refresh</mat-icon> Erneut verarbeiten</button>
                    }
                  </td>
                </ng-container>
                <tr mat-header-row *matHeaderRowDef="columns"></tr>
                <tr mat-row *matRowDef="let row; columns: columns"></tr>
              </table>
            </div>
          </section>
        </div>
      } @else if (!error()) {
        <mat-progress-bar mode="indeterminate" aria-label="Dokument wird geladen" />
      }
    </div>
  `,
  styles: `
    .back { display: inline-block; margin-bottom: 6px; text-decoration: none; font-size: 0.9rem; }
    .grid { display: grid; grid-template-columns: minmax(280px, 380px) minmax(0, 1fr); gap: 16px; align-items: start; margin-top: 16px; }
    @media (max-width: 1000px) { .grid { grid-template-columns: 1fr; } }
    form { display: grid; gap: 8px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; min-width: 640px; }
    .small { font-size: 0.8rem; }
    .error { color: var(--sp-danger); max-width: 360px; margin-top: 4px; }
    .callout { margin-bottom: 8px; }
  `,
})
export class DocumentDetailPage {
  private readonly api = inject(ApiService);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(NotifyService);
  private readonly fb = inject(NonNullableFormBuilder);

  readonly id = input.required<string>();

  protected readonly columns = ['version', 'file', 'status', 'result', 'actions'];
  protected readonly categories = Object.entries(KNOWLEDGE_CATEGORY_LABELS) as [KnowledgeCategory, string][];
  protected readonly doc = signal<DocumentDetail | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = busy;
  private readonly reload$ = new Subject<string>();

  protected readonly form = this.fb.group({
    title: this.fb.control('', [Validators.required, Validators.minLength(3)]),
    description: this.fb.control(''),
    category: this.fb.control<KnowledgeCategory>('ALLGEMEIN'),
  });

  constructor() {
    this.reload$
      .pipe(
        switchMap((id) => {
          const fetch = () => this.api.document(id);
          return fetch().pipe(expand((d) => (busy(d) ? timer(2000).pipe(switchMap(fetch)) : EMPTY)));
        }),
        takeUntilDestroyed(),
      )
      .subscribe({
        next: (d) => {
          const first = this.doc() === null;
          this.doc.set(d);
          if (first || this.form.pristine) {
            this.form.reset({ title: d.title, description: d.description, category: d.category });
          }
        },
        error: (e) => this.error.set(toApiError(e).message),
      });
    effect(() => {
      const id = this.id();
      untracked(() => this.reload$.next(id));
    });
  }

  protected saveMeta(d: DocumentDetail): void {
    this.api.updateDocument(d.id, this.form.getRawValue()).subscribe({
      next: (updated) => {
        this.doc.set(updated);
        this.form.reset({ title: updated.title, description: updated.description, category: updated.category });
        this.notify.success('Angaben gespeichert.');
      },
      error: (e) => this.notify.error(e),
    });
  }

  protected async setStatus(d: DocumentDetail, action: 'archive' | 'activate'): Promise<void> {
    if (action === 'archive') {
      const ok = await confirmAction(this.dialog, {
        title: 'Dokument archivieren?',
        message: 'Das Dokument wird bei neuen Analysen nicht mehr berücksichtigt. Bestehende Analysen behalten ihre Quellen.',
        confirmLabel: 'Archivieren',
      });
      if (!ok) return;
    }
    this.api.setDocumentStatus(d.id, action).subscribe({
      next: (updated) => {
        this.doc.set(updated);
        this.notify.success(action === 'archive' ? 'Dokument archiviert.' : 'Dokument aktiviert.');
      },
      error: (e) => this.notify.error(e),
    });
  }

  protected newVersion(d: DocumentDetail): void {
    this.dialog
      .open(UploadDialogComponent, { data: { documentId: d.id, documentTitle: d.title }, width: '560px', maxWidth: '96vw' })
      .afterClosed()
      .subscribe((res) => {
        if (!res) return;
        this.notify.success('Neue Version hochgeladen – die Verarbeitung läuft.');
        this.reload$.next(d.id);
      });
  }

  protected reprocess(d: DocumentDetail, versionId: string): void {
    this.api.reprocess(d.id, versionId).subscribe({
      next: () => {
        this.notify.success('Verarbeitung neu gestartet.');
        this.reload$.next(d.id);
      },
      error: (e) => this.notify.error(e),
    });
  }
}
