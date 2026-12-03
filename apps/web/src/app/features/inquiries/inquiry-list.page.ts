import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatPaginatorIntl, MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTableModule } from '@angular/material/table';
import { Router, RouterLink } from '@angular/router';
import { catchError, combineLatest, debounceTime, distinctUntilChanged, finalize, map, of, startWith, switchMap } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { toApiError } from '../../core/http';
import { formatReference, mailFetchMessage, RESOLUTION_LABELS } from '../../core/labels';
import { NotifyService } from '../../core/notify.service';
import { InquiryListItem, InquiryResolution, InquiryStatus, Page } from '../../core/models';
import { germanPaginatorIntl } from '../../shared/paginator-intl';
import { AnswerabilityChip, CategoryChip, EmptyStateComponent, InquiryStatusChip } from '../../shared/ui';

type ListState = { loading: true } | { loading: false; page: Page<InquiryListItem> } | { loading: false; error: string };

@Component({
  selector: 'app-inquiry-list-page',
  imports: [
    DatePipe,
    RouterLink,
    ReactiveFormsModule,
    MatTableModule,
    MatPaginatorModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    EmptyStateComponent,
    InquiryStatusChip,
    AnswerabilityChip,
    CategoryChip,
  ],
  providers: [{ provide: MatPaginatorIntl, useFactory: germanPaginatorIntl }],
  template: `
    <div class="page">
      <header class="page-header">
        <div>
          <h1>Kundenanfragen</h1>
          <p class="subtitle">Anfragen erfassen, analysieren lassen und Antwortentwürfe prüfen.</p>
        </div>
        <div class="actions">
          @if (mailEnabled()) {
            <button mat-stroked-button type="button" (click)="fetchMail()" [disabled]="fetching()">
              <mat-icon>move_to_inbox</mat-icon> {{ fetching() ? 'Postfach wird abgerufen …' : 'Postfach abrufen' }}
            </button>
          }
          <a mat-flat-button routerLink="/anfragen/neu"><mat-icon>add</mat-icon> Neue Anfrage</a>
        </div>
      </header>

      <section class="card">
        <div class="filters">
          <mat-form-field class="search">
            <mat-label>Suchen</mat-label>
            <mat-icon matPrefix>search</mat-icon>
            <input matInput [formControl]="search" placeholder="Betreff oder Nachricht" />
          </mat-form-field>
          <mat-button-toggle-group [value]="status()" (change)="setStatus($event.value)" aria-label="Status filtern" hideSingleSelectionIndicator>
            <mat-button-toggle value="OPEN">Offen</mat-button-toggle>
            <mat-button-toggle value="NEW">Neu</mat-button-toggle>
            <mat-button-toggle value="IN_REVIEW">In Prüfung</mat-button-toggle>
            <mat-button-toggle value="APPROVED">Freigegeben</mat-button-toggle>
            <mat-button-toggle value="DONE">Erledigt</mat-button-toggle>
            <mat-button-toggle value="">Alle</mat-button-toggle>
          </mat-button-toggle-group>
        </div>

        @let s = state();
        @if (s.loading) {
          <mat-progress-bar mode="indeterminate" aria-label="Anfragen werden geladen" />
        }
        @if (!s.loading && 'error' in s) {
          <div class="card-pad"><div class="callout danger" role="alert"><mat-icon>error</mat-icon><p>{{ s.error }}</p></div></div>
        }
        @if (!s.loading && 'page' in s) {
          @if (s.page.total === 0) {
            @if (status() === 'DONE' && !hasSearch()) {
              <app-empty-state icon="done_all" title="Noch nichts erledigt" text="Als erledigt markierte Anfragen erscheinen hier – mit Art des Abschlusses und Datum." />
            } @else if (isFiltered()) {
              <app-empty-state icon="search_off" title="Keine Treffer" text="Für diese Filter gibt es keine Anfragen." />
            } @else if (status() === 'OPEN') {
              <app-empty-state icon="task_alt" title="Keine offenen Anfragen" text="Alle Anfragen sind erledigt – oder es wurde noch keine erfasst.">
                <a mat-flat-button routerLink="/anfragen/neu"><mat-icon>add</mat-icon> Anfrage erfassen</a>
              </app-empty-state>
            } @else {
              <app-empty-state icon="inbox" title="Noch keine Anfragen" text="Erfassen Sie die erste Kundenanfrage oder wählen Sie eine vorbereitete Demo-Anfrage aus.">
                <a mat-flat-button routerLink="/anfragen/neu"><mat-icon>add</mat-icon> Erste Anfrage erfassen</a>
              </app-empty-state>
            }
          } @else {
            <div class="table-wrap">
              <table mat-table [dataSource]="s.page.items" aria-label="Kundenanfragen">
                <ng-container matColumnDef="ref">
                  <th mat-header-cell *matHeaderCellDef>Nr.</th>
                  <td mat-cell *matCellDef="let row" class="mono">{{ ref(row.referenceNumber) }}</td>
                </ng-container>
                <ng-container matColumnDef="subject">
                  <th mat-header-cell *matHeaderCellDef>Betreff</th>
                  <td mat-cell *matCellDef="let row">
                    <a class="subject" [routerLink]="['/anfragen', row.id]">{{ row.subject }}</a>
                    <div class="muted small">
                      @if (row.source === 'EMAIL') {
                        <span class="source-mail"><mat-icon aria-hidden="true">mail</mat-icon> E-Mail{{ row.customerName ? ' von ' + row.customerName : '' }}</span>
                      } @else {
                        {{ row.building || '–' }}{{ row.unit ? ', ' + row.unit : '' }}
                      }
                    </div>
                  </td>
                </ng-container>
                <ng-container matColumnDef="category">
                  <th mat-header-cell *matHeaderCellDef>Kategorie</th>
                  <td mat-cell *matCellDef="let row">
                    @if (row.latestCategory) { <app-category [value]="row.latestCategory" /> } @else { <span class="muted">nicht analysiert</span> }
                  </td>
                </ng-container>
                <ng-container matColumnDef="answerability">
                  <th mat-header-cell *matHeaderCellDef>Grundlage</th>
                  <td mat-cell *matCellDef="let row">
                    @if (row.latestAnalysisStatus === 'FAILED') {
                      <span class="chip danger">Analyse fehlgeschlagen</span>
                    } @else if (row.latestAnswerability) {
                      <app-answerability [value]="row.latestAnswerability" />
                    } @else { <span class="muted">–</span> }
                  </td>
                </ng-container>
                <ng-container matColumnDef="status">
                  <th mat-header-cell *matHeaderCellDef>Status</th>
                  <td mat-cell *matCellDef="let row">
                    <app-inquiry-status [status]="row.status" />
                    @if (row.status === 'DONE' && row.resolution) {
                      <div class="muted small">{{ resolutionLabel(row.resolution) }}{{ row.closedAt ? ' · ' + (row.closedAt | date: 'dd.MM.yyyy') : '' }}</div>
                    }
                    @if (row.newMessage) {
                      <div><span class="chip warning new-message"><mat-icon aria-hidden="true">mark_email_unread</mat-icon> Neue Nachricht</span></div>
                    }
                  </td>
                </ng-container>
                <ng-container matColumnDef="created">
                  <th mat-header-cell *matHeaderCellDef>Eingang</th>
                  <td mat-cell *matCellDef="let row">
                    {{ row.createdAt | date: 'dd.MM.yyyy, HH:mm' }}
                    <div class="muted small">{{ row.createdByName ?? 'aus dem Postfach' }}</div>
                    @if (row.lastFollowUpAt) {
                      <div class="muted small">Letzte Nachricht {{ row.lastFollowUpAt | date: 'dd.MM.yyyy, HH:mm' }}</div>
                    }
                  </td>
                </ng-container>
                <tr mat-header-row *matHeaderRowDef="columns"></tr>
                <tr mat-row *matRowDef="let row; columns: columns" class="clickable" (click)="open(row)"></tr>
              </table>
            </div>
            <mat-paginator
              [length]="s.page.total"
              [pageIndex]="page() - 1"
              [pageSize]="pageSize()"
              [pageSizeOptions]="[10, 20, 50]"
              (page)="onPage($event)"
            />
          }
        }
      </section>
    </div>
  `,
  styles: `
    .filters { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; padding: 16px 16px 8px; }
    .search { flex: 1 1 280px; max-width: 420px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; min-width: 760px; }
    .subject { font-weight: 600; color: var(--sp-navy-900); text-decoration: none; }
    .subject:hover { text-decoration: underline; }
    .small { font-size: 0.8rem; }
    .source-mail { display: inline-flex; align-items: center; gap: 4px; }
    .source-mail .mat-icon { font-size: 16px; width: 16px; height: 16px; }
  `,
})
export class InquiryListPage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);
  private readonly auth = inject(AuthService);

  protected readonly mailEnabled = computed(() => this.auth.systemInfo()?.mailEnabled ?? false);
  protected readonly fetching = signal(false);
  /** Incremented to reload the list (e.g. after fetching the mailbox). */
  private readonly reload = signal(0);

  protected readonly columns = ['ref', 'subject', 'category', 'answerability', 'status', 'created'];
  protected readonly search = new FormControl('', { nonNullable: true });
  /** Default: open inquiries only (everything except DONE). */
  protected readonly status = signal<InquiryStatus | 'OPEN' | ''>('OPEN');
  protected readonly page = signal(1);
  protected readonly pageSize = signal(20);
  protected readonly ref = formatReference;

  private readonly searchTerm = toSignal(
    this.search.valueChanges.pipe(debounceTime(300), map((v) => v.trim()), distinctUntilChanged()),
    { initialValue: '' },
  );
  protected readonly hasSearch = () => !!this.searchTerm();
  protected readonly isFiltered = () => this.hasSearch() || (!!this.status() && this.status() !== 'OPEN');

  protected readonly state = toSignal(
    combineLatest([
      toObservable(this.searchTerm),
      toObservable(this.status),
      toObservable(this.page),
      toObservable(this.pageSize),
      toObservable(this.reload),
    ]).pipe(
      switchMap(([search, status, page, pageSize]) =>
        this.api.listInquiries({ page, pageSize, status: status || null, search: search || null }).pipe(
          map((p): ListState => ({ loading: false, page: p })),
          catchError((e) => of<ListState>({ loading: false, error: toApiError(e).message })),
          startWith<ListState>({ loading: true }),
        ),
      ),
    ),
    { initialValue: { loading: true } as ListState },
  );

  /** Takes over unread e-mails as inquiries (nothing is sent). */
  protected fetchMail(): void {
    this.fetching.set(true);
    this.api
      .fetchMail()
      .pipe(finalize(() => this.fetching.set(false)))
      .subscribe({
        next: (summary) => {
          this.notify.success(mailFetchMessage(summary));
          // New inquiries and answers to existing ones (status, order and marker change).
          if (summary.imported > 0 || summary.followUps > 0) this.reload.update((n) => n + 1);
        },
        error: (err) => this.notify.error(err),
      });
  }

  protected setStatus(value: InquiryStatus | 'OPEN' | ''): void {
    this.status.set(value);
    this.page.set(1);
  }

  protected onPage(e: PageEvent): void {
    this.pageSize.set(e.pageSize);
    this.page.set(e.pageIndex + 1);
  }

  protected resolutionLabel(resolution: InquiryResolution | null): string {
    return resolution ? RESOLUTION_LABELS[resolution] : '';
  }

  protected open(row: InquiryListItem): void {
    void this.router.navigate(['/anfragen', row.id]);
  }
}
