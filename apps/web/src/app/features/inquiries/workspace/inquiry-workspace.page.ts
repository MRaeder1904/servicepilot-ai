import { BreakpointObserver } from '@angular/cdk/layout';
import { TextFieldModule } from '@angular/cdk/text-field';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, HostListener, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router, RouterLink } from '@angular/router';
import { finalize, map } from 'rxjs';
import { ApiService } from '../../../core/api.service';
import { AuthService } from '../../../core/auth.service';
import { HasUnsavedChanges } from '../../../core/guards';
import { ApiError, toApiError } from '../../../core/http';
import {
  AUDIT_ACTION_LABELS,
  CHANGE_TYPE_LABELS,
  CITATION_STATUS_LABELS,
  errorTitle,
  formatReference,
  RESOLUTION_LABELS,
} from '../../../core/labels';
import { AnalysisSource, DraftRevision, HistoryEvent, InquiryDetail, InquiryResolution } from '../../../core/models';
import { NotifyService } from '../../../core/notify.service';
import { confirmAction } from '../../../shared/confirm-dialog.component';
import { DiffViewComponent } from '../../../shared/diff-view.component';
import { AnswerabilityChip, CategoryChip, EmptyStateComponent, InquiryStatusChip } from '../../../shared/ui';
import { askCloseInquiry } from './close-inquiry-dialog.component';
import { SourceDialogComponent } from './source-dialog.component';

interface ConflictInfo {
  currentRevision: number;
  updatedBy: string | null;
}

@Component({
  selector: 'app-inquiry-workspace-page',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    TextFieldModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDialogModule,
    MatExpansionModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    DiffViewComponent,
    EmptyStateComponent,
    InquiryStatusChip,
    AnswerabilityChip,
    CategoryChip,
  ],
  templateUrl: './inquiry-workspace.page.html',
  styleUrl: './inquiry-workspace.page.scss',
})
export class InquiryWorkspacePage implements HasUnsavedChanges {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(NotifyService);
  protected readonly auth = inject(AuthService);

  /** Route parameter and optional ?analysieren=1 (bound via withComponentInputBinding). */
  readonly id = input.required<string>();
  readonly analysieren = input<string>();

  protected readonly labels = { citation: CITATION_STATUS_LABELS, audit: AUDIT_ACTION_LABELS, change: CHANGE_TYPE_LABELS };
  protected readonly errorTitle = errorTitle;
  protected readonly ref = formatReference;
  protected readonly resolutionLabels = RESOLUTION_LABELS;
  /** "Name <address>" of an e-mail participant. */
  protected address(name: string | null, address: string | null): string {
    if (!address) return name ?? 'unbekannt';
    return name ? `${name} <${address}>` : `<${address}>`;
  }

  protected readonly isWide = toSignal(
    inject(BreakpointObserver).observe('(min-width: 1280px)').pipe(map((s) => s.matches)),
    { initialValue: true },
  );

  // ----- server state -----
  protected readonly detail = signal<InquiryDetail | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly analysis = computed(() => this.detail()?.latestAnalysis ?? null);
  protected readonly draft = computed(() => this.detail()?.draft ?? null);
  protected readonly isApproved = computed(() => this.draft()?.status === 'APPROVED');
  /** Closed by a person: read-only until reopened (or until the customer writes again). */
  protected readonly isDone = computed(() => this.detail()?.inquiry.status === 'DONE');

  // ----- UI state -----
  protected readonly analyzing = signal(false);
  protected readonly saving = signal(false);
  protected readonly approving = signal(false);
  protected readonly changingStatus = signal(false);
  protected readonly savingMailDraft = signal(false);
  protected readonly mailEnabled = computed(() => this.auth.systemInfo()?.mailEnabled ?? false);
  protected readonly editorText = signal('');
  protected readonly view = signal<'edit' | 'compare'>('edit');
  protected readonly conflict = signal<ConflictInfo | null>(null);
  protected readonly tabIndex = signal(1);
  protected readonly revisions = signal<DraftRevision[] | null>(null);
  protected readonly history = signal<HistoryEvent[] | null>(null);
  /** The history panel is expanded – reload its content together with the inquiry. */
  private readonly historyOpen = signal(false);

  protected readonly dirty = computed(() => {
    const d = this.draft();
    return !!d && d.status === 'DRAFT' && this.editorText() !== d.currentText;
  });

  protected readonly validClaims = computed(() => (this.analysis()?.claims ?? []).filter((c) => c.status === 'FORMALLY_VALID'));
  protected readonly invalidClaims = computed(() => (this.analysis()?.claims ?? []).filter((c) => c.status !== 'FORMALLY_VALID'));
  protected readonly warnings = computed(() =>
    (this.analysis()?.warnings ?? []).filter((w) => !['NO_SOURCES', 'POSSIBLE_INJECTION'].includes(w.code)),
  );
  protected readonly noBasis = computed(() => {
    const a = this.analysis();
    return !!a && a.status === 'SUCCEEDED' && (a.sources.length === 0 || a.answerability === 'INSUFFICIENT');
  });

  private autoAnalyzeDone = false;

  constructor() {
    // (Re)load whenever the route id changes.
    effect(() => {
      const id = this.id();
      untracked(() => this.load(id));
    });
  }

  hasUnsavedChanges(): boolean {
    return this.dirty();
  }

  @HostListener('window:beforeunload', ['$event'])
  protected beforeUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }

  protected onEditorKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      this.save();
    }
  }

  private load(id: string, keepEditor = false): void {
    this.loadError.set(null);
    this.api.inquiry(id).subscribe({
      next: (detail) => {
        // Evaluate "dirty" against the state BEFORE the reload, otherwise a newly created
        // draft would be compared with the empty editor and look like unsaved changes.
        const hadUnsavedChanges = this.dirty();
        this.detail.set(detail);
        if (!keepEditor || !hadUnsavedChanges) this.editorText.set(detail.draft?.currentText ?? '');
        if (!this.autoAnalyzeDone && this.analysieren() && !detail.latestAnalysis) {
          this.autoAnalyzeDone = true;
          void this.router.navigate([], { queryParams: {}, replaceUrl: true });
          this.runAnalysis();
        }
        this.resetHistory();
      },
      error: (err) => this.loadError.set(toApiError(err).message),
    });
  }

  // ----- analysis -----
  protected runAnalysis(): void {
    const id = this.id();
    this.analyzing.set(true);
    this.api
      .analyze(id)
      .pipe(finalize(() => this.analyzing.set(false)))
      .subscribe({
        next: ({ analysis, draftCreated }) => {
          if (analysis.status === 'FAILED') {
            this.notify.error(`${errorTitle(analysis.errorCode)}: ${analysis.errorMessage ?? ''}`);
          } else if (draftCreated) {
            this.notify.success('Analyse abgeschlossen – Antwortentwurf erstellt.');
          } else {
            this.notify.success('Analyse abgeschlossen. Der bestehende Entwurf wurde nicht verändert.');
          }
          this.load(id, true);
        },
        error: (err) => {
          this.notify.error(err);
          this.load(id, true);
        },
      });
  }

  protected async adoptLatest(): Promise<void> {
    const a = this.analysis();
    const d = this.draft();
    if (!a) return;
    const approved = d?.status === 'APPROVED';
    const ok = await confirmAction(this.dialog, {
      title: 'Neuen Entwurf übernehmen?',
      message: approved
        ? 'Die Antwort ist bereits freigegeben. Wenn Sie den neuen Entwurf übernehmen, wird die Freigabe zur Bearbeitung geöffnet. Die bisherige Freigabe bleibt im Verlauf erhalten.'
        : this.dirty()
          ? 'Der aktuelle Entwurf (inklusive ungespeicherter Änderungen) wird durch den Entwurf der neuesten Analyse ersetzt. Frühere Fassungen bleiben im Verlauf erhalten.'
          : 'Der aktuelle Entwurf wird durch den Entwurf der neuesten Analyse ersetzt. Frühere Fassungen bleiben im Verlauf erhalten.',
      confirmLabel: 'Entwurf übernehmen',
      danger: approved,
    });
    if (!ok) return;
    this.api.adoptAnalysis(this.id(), a.id, d?.revision, approved).subscribe({
      next: () => {
        this.notify.success('Neuer Entwurf übernommen.');
        this.editorText.set(a.draftReply ?? '');
        this.load(this.id());
      },
      error: (err) => this.handleWriteError(err),
    });
  }

  // ----- draft -----
  protected save(): void {
    const d = this.draft();
    if (!d || !this.dirty() || this.saving()) return;
    this.saving.set(true);
    this.api
      .saveDraft(this.id(), this.editorText(), d.revision)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (draft) => {
          this.conflict.set(null);
          this.patchDraft(draft);
          this.resetHistory();
          this.notify.success(`Entwurf gespeichert (Revision ${draft.revision}).`);
        },
        error: (err) => this.handleWriteError(err),
      });
  }

  protected async approve(): Promise<void> {
    const d = this.draft();
    if (!d || this.dirty()) return;
    const ok = await confirmAction(this.dialog, {
      title: 'Antwort freigeben?',
      message: `Revision ${d.revision} wird als freigegebene Fassung unveränderbar gespeichert – mit Zeitpunkt und Ihrem Namen.\n\nDie Freigabe ist eine interne Bestätigung. Es wird keine E-Mail versendet.`,
      confirmLabel: 'Freigeben',
    });
    if (!ok) return;
    this.approving.set(true);
    this.api
      .approveDraft(this.id(), d.revision)
      .pipe(finalize(() => this.approving.set(false)))
      .subscribe({
        next: () => {
          this.notify.success('Antwort erfolgreich freigegeben.');
          this.load(this.id());
        },
        error: (err) => this.handleWriteError(err),
      });
  }

  protected async reopen(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    const ok = await confirmAction(this.dialog, {
      title: 'Freigabe zur Bearbeitung öffnen?',
      message: 'Der Entwurf kann danach wieder bearbeitet und erneut freigegeben werden. Die bisherige Freigabe bleibt im Verlauf erhalten.',
      confirmLabel: 'Zur Bearbeitung öffnen',
    });
    if (!ok) return;
    this.api.reopenDraft(this.id(), d.revision).subscribe({
      next: () => this.load(this.id()),
      error: (err) => this.handleWriteError(err),
    });
  }

  /** Stores the approved version as reply draft in the mailbox. Nothing is sent. */
  protected async saveMailDraft(): Promise<void> {
    const d = this.draft();
    const mail = this.detail()?.email;
    if (!d || !mail || d.status !== 'APPROVED') return;
    const ok = await confirmAction(this.dialog, {
      title: 'Als Entwurf ins Postfach legen?',
      message: `Die freigegebene Fassung (Revision ${d.approvedRevision}) wird als Antwort an ${mail.replyTo?.address ?? 'den Absender'} im Entwurfsordner des Postfachs gespeichert.\n\nEs wird nichts versendet: Prüfen und senden Sie die Antwort in Ihrem E-Mail-Programm.`,
      confirmLabel: 'Entwurf ablegen',
    });
    if (!ok) return;
    this.savingMailDraft.set(true);
    this.api
      .saveMailDraft(this.id(), d.revision)
      .pipe(finalize(() => this.savingMailDraft.set(false)))
      .subscribe({
        next: (email) => {
          const current = this.detail();
          if (current) this.detail.set({ ...current, email });
          this.resetHistory();
          this.notify.success('Antwort als Entwurf im Postfach abgelegt – es wurde nichts versendet.');
        },
        error: (err) => {
          this.notify.error(err);
          // The draft state changed meanwhile (e.g. reopened or already stored by someone else).
          if (['REVISION_CONFLICT', 'MAIL_DRAFT_EXISTS', 'DRAFT_NOT_APPROVED', 'INQUIRY_DONE'].includes(toApiError(err).code)) this.load(this.id());
        },
      });
  }

  // ----- inquiry status -----
  /** Marks the inquiry as done (answered or no answer needed). Nothing is sent. */
  protected async closeInquiry(): Promise<void> {
    const d = this.detail();
    if (!d || this.isDone() || this.changingStatus()) return;
    if (this.dirty()) {
      const discard = await confirmAction(this.dialog, {
        title: 'Ungespeicherte Änderungen verwerfen?',
        message: 'Der Entwurf enthält ungespeicherte Änderungen. Eine erledigte Anfrage ist schreibgeschützt – speichern Sie vorher, wenn Sie die Änderungen behalten möchten.',
        confirmLabel: 'Verwerfen und fortfahren',
        danger: true,
      });
      if (!discard) return;
    }
    const choice = await askCloseInquiry(this.dialog, { canCloseAsAnswered: d.canCloseAsAnswered, fromEmail: d.inquiry.source === 'EMAIL' });
    if (!choice) return;
    this.changingStatus.set(true);
    this.api
      .closeInquiry(this.id(), choice.resolution, choice.note)
      .pipe(finalize(() => this.changingStatus.set(false)))
      .subscribe({
        next: (detail) => {
          this.applyDetail(detail);
          this.notify.success('Anfrage als erledigt markiert – es wurde nichts versendet.');
        },
        error: (err) => {
          this.notify.error(err);
          if (['INQUIRY_DONE', 'NOT_ANSWERED'].includes(toApiError(err).code)) this.load(this.id(), true);
        },
      });
  }

  protected reopenInquiry(): void {
    if (!this.isDone() || this.changingStatus()) return;
    this.changingStatus.set(true);
    this.api
      .reopenInquiry(this.id())
      .pipe(finalize(() => this.changingStatus.set(false)))
      .subscribe({
        next: (detail) => {
          // Unsaved text from before someone else closed the inquiry stays in the editor.
          this.applyDetail(detail, this.dirty());
          this.notify.success('Anfrage wieder geöffnet.');
        },
        error: (err) => {
          this.notify.error(err);
          if (toApiError(err).code === 'INQUIRY_NOT_DONE') this.load(this.id(), true);
        },
      });
  }

  private applyDetail(detail: InquiryDetail, keepEditor = false): void {
    this.conflict.set(null);
    this.detail.set(detail);
    if (!keepEditor) this.editorText.set(detail.draft?.currentText ?? '');
    this.resetHistory();
  }

  private resetHistory(): void {
    this.revisions.set(null);
    this.history.set(null);
    if (this.historyOpen()) this.loadHistory();
  }

  /** Loads the current server state into the editor (own unsaved changes are discarded). */
  protected reloadDiscardingChanges(): void {
    this.conflict.set(null);
    this.load(this.id());
  }

  protected overwriteWithMine(): void {
    const c = this.conflict();
    const d = this.draft();
    if (!c || !d) return;
    this.patchDraft({ ...d, revision: c.currentRevision });
    this.conflict.set(null);
    this.save();
  }

  private patchDraft(draft: NonNullable<InquiryDetail['draft']>): void {
    const d = this.detail();
    if (d) this.detail.set({ ...d, draft: { ...d.draft!, ...draft } });
  }

  private handleWriteError(err: unknown): void {
    const e: ApiError = toApiError(err);
    if (e.code === 'REVISION_CONFLICT') {
      const details = (e.details ?? {}) as { currentRevision?: number; updatedBy?: string };
      this.conflict.set({ currentRevision: details.currentRevision ?? 0, updatedBy: details.updatedBy ?? null });
      return;
    }
    this.notify.error(e);
    // Approved or closed by someone else meanwhile: show the current state, keep the editor text.
    if (e.code === 'DRAFT_APPROVED' || e.code === 'INQUIRY_DONE') this.load(this.id(), true);
  }

  // ----- sources / feedback / history -----
  protected openSource(source: AnalysisSource): void {
    const a = this.analysis();
    this.dialog.open(SourceDialogComponent, {
      data: { source, claims: a?.claims ?? [], mode: a?.mode ?? 'DEMO' },
      width: '760px',
      maxWidth: '96vw',
      autoFocus: 'dialog',
    });
  }

  protected openSourceById(chunkId: string): void {
    const s = this.analysis()?.sources.find((x) => x.chunkId === chunkId);
    if (s) this.openSource(s);
  }

  protected sendFeedback(rating: 'HELPFUL' | 'NOT_HELPFUL'): void {
    const a = this.analysis();
    if (!a) return;
    this.api.feedback(a.id, rating, null).subscribe({
      next: () => {
        const d = this.detail();
        if (d?.latestAnalysis) this.detail.set({ ...d, latestAnalysis: { ...d.latestAnalysis, feedback: { rating, comment: null } } });
        this.notify.success('Danke für Ihr Feedback.');
      },
      error: (err) => this.notify.error(err),
    });
  }

  protected onHistoryToggled(open: boolean): void {
    this.historyOpen.set(open);
    if (open) this.loadHistory();
  }

  private loadHistory(): void {
    if (this.history() !== null) return;
    this.api.history(this.id()).subscribe({ next: (h) => this.history.set(h), error: (e) => this.notify.error(e) });
    if (this.draft()) this.api.revisions(this.id()).subscribe({ next: (r) => this.revisions.set(r), error: () => this.revisions.set([]) });
  }

  /** History line: label plus what matters for the inquiry's status. */
  protected eventText(e: HistoryEvent): string {
    const label = AUDIT_ACTION_LABELS[e.action] ?? e.action;
    const details = e.details ?? {};
    if (e.action === 'inquiry.closed') {
      const resolution = RESOLUTION_LABELS[details['resolution'] as InquiryResolution];
      return resolution ? `${label} – ${resolution}` : label;
    }
    if (e.action === 'inquiry.follow_up_received') {
      if (details['previousStatus'] === 'DONE') return `${label} – Anfrage wieder geöffnet`;
      // Events before the status "done" existed only carry `reopened` (approval opened for editing).
      if (details['previousStatus'] === 'APPROVED' || (details['previousStatus'] === undefined && details['reopened'] === true)) {
        return `${label} – Freigabe zur Bearbeitung geöffnet`;
      }
    }
    return label;
  }

  protected scorePercent(score: number): string {
    return `${Math.round(score * 100)} %`;
  }
}
