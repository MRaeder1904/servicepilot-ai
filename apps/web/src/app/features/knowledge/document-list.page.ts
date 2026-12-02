import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTableModule } from '@angular/material/table';
import { Router, RouterLink } from '@angular/router';
import { catchError, combineLatest, EMPTY, expand, of, switchMap, timer } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { toApiError } from '../../core/http';
import { KNOWLEDGE_CATEGORY_LABELS } from '../../core/labels';
import { DocumentListItem, KnowledgeCategory, Page } from '../../core/models';
import { NotifyService } from '../../core/notify.service';
import { EmptyStateComponent, VersionStatusChip } from '../../shared/ui';
import { UploadDialogComponent } from './upload-dialog.component';

const isBusy = (p: Page<DocumentListItem>) =>
  p.items.some((d) => d.latestVersionStatus === 'PENDING' || d.latestVersionStatus === 'PROCESSING');

@Component({
  selector: 'app-document-list-page',
  imports: [DatePipe, RouterLink, MatTableModule, MatButtonModule, MatButtonToggleModule, MatIconModule, MatProgressBarModule, EmptyStateComponent, VersionStatusChip],
  template: `
    <div class="page">
      <header class="page-header">
        <div>
          <h1>Wissensbasis</h1>
          <p class="subtitle">Dokumente, auf die sich Antwortentwürfe stützen. Durchsucht werden nur aktive, erfolgreich verarbeitete Versionen.</p>
        </div>
        <div class="actions">
          <button mat-flat-button (click)="upload()"><mat-icon>upload</mat-icon> Dokument hochladen</button>
        </div>
      </header>

      <section class="card">
        <div class="filters">
          <mat-button-toggle-group [value]="status()" (change)="status.set($event.value)" aria-label="Dokumentstatus filtern" hideSingleSelectionIndicator>
            <mat-button-toggle value="">Alle</mat-button-toggle>
            <mat-button-toggle value="ACTIVE">Aktiv</mat-button-toggle>
            <mat-button-toggle value="ARCHIVED">Archiviert</mat-button-toggle>
          </mat-button-toggle-group>
          @if (processing()) {
            <span class="chip info" role="status"><mat-icon aria-hidden="true">progress_activity</mat-icon> Verarbeitung läuft – Status wird automatisch aktualisiert</span>
          }
        </div>
        @if (loading()) { <mat-progress-bar mode="indeterminate" aria-label="Dokumente werden geladen" /> }
        @if (error()) {
          <div class="card-pad"><div class="callout danger" role="alert"><mat-icon>error</mat-icon><p>{{ error() }}</p></div></div>
        }
        @if (page(); as p) {
          @if (p.total === 0) {
            <app-empty-state icon="library_books" title="Noch keine Dokumente" text="Laden Sie PDF-, TXT- oder Markdown-Dateien hoch. Sie werden automatisch in durchsuchbare Abschnitte zerlegt.">
              <button mat-flat-button (click)="upload()"><mat-icon>upload</mat-icon> Erstes Dokument hochladen</button>
            </app-empty-state>
          } @else {
            <div class="table-wrap">
              <table mat-table [dataSource]="p.items" aria-label="Wissensdokumente">
                <ng-container matColumnDef="title">
                  <th mat-header-cell *matHeaderCellDef>Titel</th>
                  <td mat-cell *matCellDef="let d">
                    <a class="title" [routerLink]="['/wissensbasis', d.id]">{{ d.title }}</a>
                    <div class="muted small">{{ d.description }}</div>
                  </td>
                </ng-container>
                <ng-container matColumnDef="category">
                  <th mat-header-cell *matHeaderCellDef>Kategorie</th>
                  <td mat-cell *matCellDef="let d">{{ categoryLabel(d.category) }}</td>
                </ng-container>
                <ng-container matColumnDef="status">
                  <th mat-header-cell *matHeaderCellDef>Dokument</th>
                  <td mat-cell *matCellDef="let d">
                    <span class="chip" [class.success]="d.status === 'ACTIVE'" [class.neutral]="d.status === 'ARCHIVED'">{{ d.status === 'ACTIVE' ? 'Aktiv' : 'Archiviert' }}</span>
                  </td>
                </ng-container>
                <ng-container matColumnDef="version">
                  <th mat-header-cell *matHeaderCellDef>Durchsuchbare Version</th>
                  <td mat-cell *matCellDef="let d">
                    @if (d.activeVersionNumber) { v{{ d.activeVersionNumber }} · {{ d.activeChunkCount }} Abschnitte } @else { <span class="muted">keine</span> }
                  </td>
                </ng-container>
                <ng-container matColumnDef="processing">
                  <th mat-header-cell *matHeaderCellDef>Letzte Verarbeitung</th>
                  <td mat-cell *matCellDef="let d">
                    @if (d.latestVersionStatus) {
                      <app-version-status [status]="d.latestVersionStatus" />
                      <span class="muted small"> v{{ d.latestVersionNumber }}</span>
                      @if (d.latestVersionError) { <div class="error small">{{ d.latestVersionError }}</div> }
                    }
                  </td>
                </ng-container>
                <ng-container matColumnDef="updated">
                  <th mat-header-cell *matHeaderCellDef>Geändert</th>
                  <td mat-cell *matCellDef="let d">{{ d.updatedAt | date: 'dd.MM.yyyy, HH:mm' }}</td>
                </ng-container>
                <tr mat-header-row *matHeaderRowDef="columns"></tr>
                <tr mat-row *matRowDef="let row; columns: columns" class="clickable" (click)="open(row)"></tr>
              </table>
            </div>
          }
        }
      </section>
    </div>
  `,
  styles: `
    .filters { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; padding: 16px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; min-width: 820px; }
    .title { font-weight: 600; color: var(--sp-navy-900); text-decoration: none; }
    .small { font-size: 0.8rem; }
    .error { color: var(--sp-danger); max-width: 320px; }
  `,
})
export class DocumentListPage {
  private readonly api = inject(ApiService);
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);

  protected readonly columns = ['title', 'category', 'status', 'version', 'processing', 'updated'];
  protected readonly categoryLabel = (c: KnowledgeCategory) => KNOWLEDGE_CATEGORY_LABELS[c];
  protected readonly status = signal<'' | 'ACTIVE' | 'ARCHIVED'>('');
  protected readonly page = signal<Page<DocumentListItem> | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly processing = signal(false);
  private readonly refresh = signal(0);

  constructor() {
    // Load on filter change; while documents are being processed, poll every 2 s.
    combineLatest([toObservable(this.status), toObservable(this.refresh)])
      .pipe(
        switchMap(([status]) => {
          const fetch = () => this.api.listDocuments({ page: 1, pageSize: 100, status: status || null });
          return fetch().pipe(
            expand((p) => (isBusy(p) ? timer(2000).pipe(switchMap(fetch)) : EMPTY)),
            catchError((e) => {
              this.error.set(toApiError(e).message);
              this.loading.set(false);
              return of(null);
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((p) => {
        if (!p) return;
        this.loading.set(false);
        this.error.set(null);
        this.processing.set(isBusy(p));
        this.page.set(p);
      });
  }

  protected upload(): void {
    this.dialog
      .open(UploadDialogComponent, { data: {}, width: '560px', maxWidth: '96vw' })
      .afterClosed()
      .subscribe((res) => {
        if (!res) return;
        this.notify.success('Dokument hochgeladen – die Verarbeitung läuft.');
        this.refresh.update((n) => n + 1);
      });
  }

  protected open(d: DocumentListItem): void {
    void this.router.navigate(['/wissensbasis', d.id]);
  }
}
