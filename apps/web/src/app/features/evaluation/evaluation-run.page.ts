import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import { EMPTY, expand, Subject, switchMap, timer } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { toApiError } from '../../core/http';
import { ANSWERABILITY_LABELS, CATEGORY_LABELS, CITATION_STATUS_LABELS } from '../../core/labels';
import { EvalResult, EvalRunDetail } from '../../core/models';
import { NotifyService } from '../../core/notify.service';
import { avgRating, ms, NA, pct, usd } from './format';

type Filter = 'ALL' | 'DEVIATIONS' | 'UNRATED';

@Component({
  selector: 'app-rating-form',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatSelectModule, MatInputModule, MatButtonModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="save()" class="rating" novalidate>
      @for (dim of dims; track dim.key) {
        <mat-form-field>
          <mat-label>{{ dim.label }}</mat-label>
          <mat-select [formControlName]="dim.key">
            @for (n of [1, 2, 3, 4, 5]; track n) { <mat-option [value]="n">{{ n }}</mat-option> }
          </mat-select>
        </mat-form-field>
      }
      <mat-form-field class="comment">
        <mat-label>Kommentar (optional)</mat-label>
        <input matInput formControlName="comment" maxlength="1000" />
      </mat-form-field>
      <button mat-stroked-button type="submit" [disabled]="form.invalid || saving()">Bewertung speichern</button>
    </form>
  `,
  styles: `
    .rating { display: grid; grid-template-columns: repeat(4, minmax(120px, 1fr)); gap: 8px 12px; align-items: center; }
    .comment { grid-column: span 3; }
    @media (max-width: 800px) { .rating { grid-template-columns: 1fr 1fr; } .comment { grid-column: span 2; } }
  `,
})
export class RatingFormComponent {
  private readonly api = inject(ApiService);
  private readonly notify = inject(NotifyService);
  private readonly fb = inject(NonNullableFormBuilder);
  readonly result = input.required<EvalResult>();
  protected readonly saving = signal(false);
  protected readonly dims = [
    { key: 'correctness', label: 'Fachliche Richtigkeit' },
    { key: 'completeness', label: 'Vollständigkeit' },
    { key: 'groundedness', label: 'Belegbarkeit' },
    { key: 'clarity', label: 'Verständlichkeit' },
  ] as const;

  protected readonly form = this.fb.group({
    correctness: this.fb.control<number | null>(null, Validators.required),
    completeness: this.fb.control<number | null>(null, Validators.required),
    groundedness: this.fb.control<number | null>(null, Validators.required),
    clarity: this.fb.control<number | null>(null, Validators.required),
    comment: this.fb.control(''),
  });

  constructor() {
    effect(() => {
      const r = this.result();
      untracked(() =>
        this.form.reset({
          correctness: r.ratingCorrectness,
          completeness: r.ratingCompleteness,
          groundedness: r.ratingGroundedness,
          clarity: r.ratingClarity,
          comment: r.ratingComment ?? '',
        }),
      );
    });
  }

  protected save(): void {
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.api
      .rate(this.result().id, {
        correctness: v.correctness!,
        completeness: v.completeness!,
        groundedness: v.groundedness!,
        clarity: v.clarity!,
        comment: v.comment.trim() || null,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.form.markAsPristine();
          this.notify.success('Bewertung gespeichert.');
        },
        error: (e) => {
          this.saving.set(false);
          this.notify.error(e);
        },
      });
  }
}

@Component({
  selector: 'app-evaluation-run-page',
  imports: [DatePipe, RouterLink, MatExpansionModule, MatIconModule, MatButtonModule, MatButtonToggleModule, MatProgressBarModule, RatingFormComponent],
  template: `
    <div class="page">
      @if (error()) { <div class="callout danger" role="alert"><mat-icon>error</mat-icon><p>{{ error() }}</p></div> }
      @if (run(); as r) {
        <header class="page-header">
          <div>
            <a routerLink="/auswertung" class="back"><span aria-hidden="true">←</span> Auswertung</a>
            <h1>Evaluationslauf vom {{ r.startedAt | date: 'dd.MM.yyyy, HH:mm' }}</h1>
            <div class="row">
              @if (r.mode === 'DEMO') { <span class="chip demo"><mat-icon>science</mat-icon> Demomodus – simuliert</span> }
              @else { <span class="chip info"><mat-icon>auto_awesome</mat-icon> KI-Modus – gemessen</span> }
              @switch (r.status) {
                @case ('RUNNING') { <span class="chip info">läuft {{ r.completedCases }}/{{ r.totalCases }}</span> }
                @case ('COMPLETED') { <span class="chip success">abgeschlossen</span> }
                @default { <span class="chip danger">abgebrochen</span> }
              }
            </div>
          </div>
        </header>
        @if (r.status === 'RUNNING') { <mat-progress-bar mode="determinate" [value]="(r.completedCases / r.totalCases) * 100" aria-label="Fortschritt" /> }
        @if (r.mode === 'DEMO') {
          <div class="callout demo"><mat-icon>science</mat-icon><p><strong>Simulierte Ergebnisse</strong>Diese Werte stammen aus der regelbasierten Simulation des Demomodus. Sie dürfen nicht als gemessene Qualität eines Sprachmodells verstanden werden.</p></div>
        }

        <section class="card card-pad facts">
          <div><span>Anbieter / Modell</span><strong>{{ r.provider }} / {{ r.model }}</strong></div>
          <div><span>Embeddings</span><strong>{{ r.embeddingModel ?? 'keine (Volltextsuche)' }}</strong></div>
          <div><span>Retrieval</span><strong>{{ r.retrievalMethod === 'VECTOR' ? 'Vektorsuche (pgvector)' : 'Volltextsuche' }}</strong></div>
          <div><span>Promptversion</span><strong>{{ r.promptVersion }}</strong></div>
          <div><span>Datensatz</span><strong>{{ r.datasetVersion }} · {{ r.split }}</strong></div>
          <div><span>Zeitraum</span><strong>{{ r.startedAt | date: 'HH:mm:ss' }} – {{ r.finishedAt ? (r.finishedAt | date: 'HH:mm:ss') : 'läuft' }}</strong></div>
          <div><span>Gestartet von</span><strong>{{ r.startedByName ?? 'Kommandozeile' }}</strong></div>
        </section>

        @if (r.metrics; as m) {
          <h2 class="section-title">Automatisch gemessen</h2>
          <div class="metrics">
            <div class="metric card"><span>Kategoriegenauigkeit</span><strong>{{ pct(m.categoryAccuracy) }}</strong><small>Kategorie = Referenz</small></div>
            <div class="metric card"><span>Antwortbarkeit</span><strong>{{ pct(m.answerabilityAgreement) }}</strong><small>Übereinstimmung mit Referenz</small></div>
            <div class="metric card"><span>Erwartete Quellen gefunden</span><strong>{{ pct(m.sourceRecall) }}</strong><small>Anteil im Retrieval-Ergebnis</small></div>
            <div class="metric card"><span>Erwartete Quellen zitiert</span><strong>{{ pct(m.citedSourceRecall) }}</strong><small>mit formal gültigem Zitat</small></div>
            <div class="metric card"><span>Formal gültige Quellenangaben</span><strong>{{ pct(m.citationValidity) }}</strong><small>{{ m.claimsValid }} von {{ m.claimsTotal }}</small></div>
            <div class="metric card"><span>„Keine Grundlage“ erkannt</span><strong>{{ m.noBasisDetected }} / {{ m.noBasisCases }}</strong><small>Fälle ohne Wissensbasis</small></div>
            <div class="metric card"><span>Antwortdauer</span><strong>{{ ms(m.latency.avgMs) }}</strong><small>Ø · p95 {{ ms(m.latency.p95Ms) }}</small></div>
            <div class="metric card"><span>Token</span><strong>{{ m.tokens ? m.tokens.total.toLocaleString('de-DE') : NA }}</strong><small>{{ m.tokens ? 'Ein- ' + m.tokens.input.toLocaleString('de-DE') + ' (davon gecacht ' + m.tokens.cachedInput.toLocaleString('de-DE') + ') · Aus- ' + m.tokens.output.toLocaleString('de-DE') : 'vom Anbieter nicht geliefert' }}</small></div>
            <div class="metric card"><span>Geschätzte Kosten</span><strong>{{ usd(m.estimatedCostUsd) }}</strong><small>{{ m.costNote }}</small></div>
            <div class="metric card muted-metric"><span>Schlüsselbegriffe (Heuristik)</span><strong>{{ pct(m.pointCoverage) }}</strong><small>lexikalisch – kein Korrektheitsmaß</small></div>
          </div>
          <div class="callout info explain">
            <mat-icon>info</mat-icon>
            <p>
              <strong>Was diese Zahlen aussagen – und was nicht</strong>
              Automatisch geprüft werden Kategorie, Antwortbarkeit, gefundene Quellen und die formale Gültigkeit von Zitaten
              (Quelle existiert, war im Kontext, Zitat steht wörtlich im Abschnitt). Eine formal gültige Quelle beweist nicht,
              dass die Aussage fachlich korrekt ist. Fachliche Richtigkeit, Vollständigkeit, Belegbarkeit und Verständlichkeit
              werden ausschließlich manuell bewertet.
            </p>
          </div>
        }

        <h2 class="section-title">Manuelle Bewertung (1–5)</h2>
        <section class="card card-pad manual">
          <div><span>Bewertet</span><strong>{{ r.manualRatings.rated }} / {{ r.manualRatings.total }}</strong></div>
          <div><span>Fachliche Richtigkeit</span><strong>{{ avg(r.manualRatings.correctness) }}</strong></div>
          <div><span>Vollständigkeit</span><strong>{{ avg(r.manualRatings.completeness) }}</strong></div>
          <div><span>Belegbarkeit</span><strong>{{ avg(r.manualRatings.groundedness) }}</strong></div>
          <div><span>Verständlichkeit</span><strong>{{ avg(r.manualRatings.clarity) }}</strong></div>
        </section>

        <div class="row results-head">
          <h2 class="section-title">Einzelergebnisse</h2>
          <span class="spacer"></span>
          <mat-button-toggle-group [value]="filter()" (change)="filter.set($event.value)" aria-label="Ergebnisse filtern" hideSingleSelectionIndicator>
            <mat-button-toggle value="ALL">Alle ({{ r.results.length }})</mat-button-toggle>
            <mat-button-toggle value="DEVIATIONS">Abweichungen ({{ deviations().length }})</mat-button-toggle>
            <mat-button-toggle value="UNRATED">Unbewertet</mat-button-toggle>
          </mat-button-toggle-group>
        </div>
        <mat-accordion multi>
          @for (res of filtered(); track res.id) {
            <mat-expansion-panel>
              <mat-expansion-panel-header>
                <mat-panel-title>
                  <span class="mono key">{{ res.case.caseKey }}</span> {{ res.case.subject }}
                </mat-panel-title>
                <mat-panel-description>
                  @if (res.status === 'FAILED') {
                    <span class="chip danger">Fehler {{ res.errorCode }}</span>
                  } @else {
                    <span class="chip" [class.success]="res.categoryCorrect" [class.danger]="!res.categoryCorrect">Kategorie {{ res.categoryCorrect ? '✓' : '✗' }}</span>
                    <span class="chip" [class.success]="res.answerabilityCorrect" [class.danger]="!res.answerabilityCorrect">Antwortbarkeit {{ res.answerabilityCorrect ? '✓' : '✗' }}</span>
                    @if (res.ratedAt) { <span class="chip info">bewertet</span> }
                  }
                </mat-panel-description>
              </mat-expansion-panel-header>
              <ng-template matExpansionPanelContent>
                <div class="result-grid">
                  <div>
                    <h3 class="section-title">Eingabe</h3>
                    <p class="pre">{{ res.case.message }}</p>
                    <h3 class="section-title">Referenz vs. Ergebnis</h3>
                    <table class="compare">
                      <tr><th></th><th>Referenz</th><th>Ergebnis</th></tr>
                      <tr><td>Kategorie</td><td>{{ cat(res.case.expectedCategory) }}</td><td>{{ res.predictedCategory ? cat(res.predictedCategory) : '–' }}</td></tr>
                      <tr><td>Antwortbarkeit</td><td>{{ ans(res.case.expectedAnswerability) }}</td><td>{{ res.predictedAnswerability ? ans(res.predictedAnswerability) : '–' }}</td></tr>
                      <tr><td>Quellen</td><td>{{ res.case.expectedDocumentKeys.join(', ') || 'keine' }}</td><td>{{ (res.retrievedDocumentKeys ?? []).join(', ') || 'keine' }}</td></tr>
                      <tr><td>Zitiert</td><td></td><td>{{ (res.citedDocumentKeys ?? []).join(', ') || 'keine' }}</td></tr>
                    </table>
                    <p class="muted small">Dauer {{ ms(res.latencyMs) }} · Token {{ res.totalTokens ?? NA }} · Zitate {{ res.claimsValid ?? 0 }}/{{ res.claimsTotal ?? 0 }} formal gültig · Schlüsselbegriffe {{ pct(res.pointCoverage) }}</p>
                  </div>
                  <div>
                    @if (res.status === 'FAILED') {
                      <div class="callout danger"><mat-icon>error</mat-icon><p>{{ res.errorMessage }}</p></div>
                    } @else {
                      <h3 class="section-title">Antwortentwurf</h3>
                      <p class="pre draft">{{ res.output?.draftReply }}</p>
                      @if (res.output?.claims?.length) {
                        <h3 class="section-title">Quellenangaben</h3>
                        <ul class="claims">
                          @for (c of res.output!.claims!; track $index) {
                            <li [class.bad]="c.status !== 'FORMALLY_VALID'">{{ citation[c.status] }} – {{ c.statement }}</li>
                          }
                        </ul>
                      }
                    }
                  </div>
                </div>
                @if (res.status === 'SUCCEEDED') {
                  <h3 class="section-title">Manuelle Bewertung</h3>
                  <app-rating-form [result]="res" />
                }
              </ng-template>
            </mat-expansion-panel>
          } @empty {
            <p class="muted">Keine Ergebnisse für diesen Filter.</p>
          }
        </mat-accordion>
      } @else if (!error()) {
        <mat-progress-bar mode="indeterminate" aria-label="Lauf wird geladen" />
      }
    </div>
  `,
  styles: `
    .back { display: inline-block; margin-bottom: 6px; text-decoration: none; font-size: 0.9rem; }
    .callout { margin-bottom: 16px; }
    .facts, .manual { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .facts span, .manual span { display: block; font-size: 0.75rem; color: var(--sp-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .facts strong, .manual strong { font-weight: 600; overflow-wrap: anywhere; }
    .metrics { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; margin-bottom: 16px; }
    .metric { padding: 14px 16px; display: grid; gap: 4px; }
    .metric span { font-size: 0.8rem; color: var(--sp-text-muted); }
    .metric strong { font-size: 1.4rem; color: var(--sp-navy-900); }
    .metric small { font-size: 0.75rem; color: var(--sp-text-muted); }
    .muted-metric strong { color: #5b6678; }
    .results-head { margin-top: 8px; }
    .key { color: var(--sp-text-muted); margin-right: 8px; }
    mat-panel-description { gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
    .result-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
    @media (max-width: 1000px) { .result-grid { grid-template-columns: 1fr; } }
    .pre { white-space: pre-wrap; line-height: 1.5; margin: 0 0 12px; }
    .draft { background: #f7f9fc; border: 1px solid var(--sp-border); border-radius: 8px; padding: 10px 12px; }
    .compare { border-collapse: collapse; width: 100%; font-size: 0.88rem; margin-bottom: 8px; }
    .compare th, .compare td { text-align: left; padding: 4px 8px; border-bottom: 1px solid var(--sp-border); vertical-align: top; }
    .claims { padding-left: 18px; font-size: 0.85rem; line-height: 1.5; }
    .claims .bad { color: var(--sp-danger); }
    .small { font-size: 0.8rem; }
  `,
})
export class EvaluationRunPage {
  private readonly api = inject(ApiService);
  readonly id = input.required<string>();

  protected readonly run = signal<EvalRunDetail | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly filter = signal<Filter>('ALL');
  protected readonly pct = pct;
  protected readonly ms = ms;
  protected readonly usd = usd;
  protected readonly avg = avgRating;
  protected readonly NA = NA;
  protected readonly citation = CITATION_STATUS_LABELS;
  protected readonly cat = (c: keyof typeof CATEGORY_LABELS) => CATEGORY_LABELS[c];
  protected readonly ans = (a: keyof typeof ANSWERABILITY_LABELS) => ANSWERABILITY_LABELS[a];
  private readonly load$ = new Subject<string>();

  protected readonly deviations = computed(() =>
    (this.run()?.results ?? []).filter((r) => r.status === 'FAILED' || r.categoryCorrect === false || r.answerabilityCorrect === false),
  );
  protected readonly filtered = computed(() => {
    const results = this.run()?.results ?? [];
    switch (this.filter()) {
      case 'DEVIATIONS':
        return this.deviations();
      case 'UNRATED':
        return results.filter((r) => r.status === 'SUCCEEDED' && !r.ratedAt);
      default:
        return results;
    }
  });

  constructor() {
    this.load$
      .pipe(
        switchMap((id) => {
          const fetch = () => this.api.evalRun(id);
          return fetch().pipe(expand((r) => (r.status === 'RUNNING' ? timer(1500).pipe(switchMap(fetch)) : EMPTY)));
        }),
        takeUntilDestroyed(),
      )
      .subscribe({ next: (r) => this.run.set(r), error: (e) => this.error.set(toApiError(e).message) });
    effect(() => {
      const id = this.id();
      untracked(() => this.load$.next(id));
    });
  }
}
