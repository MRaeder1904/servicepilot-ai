import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTableModule } from '@angular/material/table';
import { MatTabsModule } from '@angular/material/tabs';
import { Router } from '@angular/router';
import { catchError, combineLatest, EMPTY, expand, of, switchMap, timer } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DatasetSummary, EvalRunListItem } from '../../core/models';
import { NotifyService } from '../../core/notify.service';
import { EmptyStateComponent } from '../../shared/ui';
import { pct } from './format';

@Component({
  selector: 'app-evaluation-list-page',
  imports: [DatePipe, MatButtonModule, MatButtonToggleModule, MatIconModule, MatProgressBarModule, MatTableModule, MatTabsModule, EmptyStateComponent],
  template: `
    <div class="page">
      <header class="page-header">
        <div>
          <h1>Auswertung</h1>
          <p class="subtitle">Systematische Messung der Analysequalität mit einem versionierten Referenzdatensatz.</p>
        </div>
      </header>

      <div class="top-grid">
        <section class="card card-pad">
          <h2 class="section-title">Datensatz</h2>
          @if (dataset(); as ds) {
            <p class="big">{{ ds.total }} <span class="muted">Fälle · Version {{ ds.version }}</span></p>
            <p class="muted">
              {{ ds.bySplit.DEV }} Entwicklungsfälle (DEV) · {{ ds.bySplit.TEST }} zurückgehaltene Prüffälle (TEST).
              Prompts und Regeln werden nur an DEV-Fällen entwickelt; aussagekräftig ist das Ergebnis auf TEST.
            </p>
          } @else {
            <p class="muted">Wird geladen …</p>
          }
        </section>
        <section class="card card-pad">
          <h2 class="section-title">Neuen Lauf starten</h2>
          <p class="muted">
            Läuft im aktuellen Modus:
            @if (auth.isDemoMode()) {
              <span class="chip demo">Demomodus – Simulation</span>
            } @else {
              <span class="chip info">KI-Modus – echtes Modell</span>
            }
          </p>
          <div class="row">
            <mat-button-toggle-group [value]="split()" (change)="split.set($event.value)" aria-label="Datensatzteil" hideSingleSelectionIndicator>
              <mat-button-toggle value="TEST">TEST</mat-button-toggle>
              <mat-button-toggle value="DEV">DEV</mat-button-toggle>
              <mat-button-toggle value="ALL">Alle</mat-button-toggle>
            </mat-button-toggle-group>
            <button mat-flat-button (click)="start()" [disabled]="starting() || hasRunning()">
              <mat-icon>play_arrow</mat-icon> Evaluation starten
            </button>
          </div>
          @if (hasRunning()) { <p class="muted small">Ein Lauf ist aktiv – bitte warten, bis er abgeschlossen ist.</p> }
        </section>
      </div>

      <section class="card">
        <mat-tab-group [selectedIndex]="modeIndex()" (selectedIndexChange)="modeIndex.set($event)" mat-stretch-tabs="false" aria-label="Läufe nach Modus">
          <mat-tab label="KI-Modus (gemessen)" />
          <mat-tab label="Demomodus (simuliert)" />
        </mat-tab-group>
        <div class="card-pad mode-note">
          @if (modeIndex() === 0) {
            <div class="callout info"><mat-icon>auto_awesome</mat-icon><p>Läufe mit dem echten Sprachmodell. Nur diese Ergebnisse beschreiben die Qualität eines Modells.</p></div>
          } @else {
            <div class="callout demo"><mat-icon>science</mat-icon><p>Läufe der regelbasierten Simulation. Sie prüfen den Ablauf und die Messung, sagen aber nichts über die Qualität eines Sprachmodells aus.</p></div>
          }
        </div>
        @if (runs() === null) { <mat-progress-bar mode="indeterminate" aria-label="Läufe werden geladen" /> }
        @if (runs(); as list) {
          @if (list.length === 0) {
            <app-empty-state icon="monitoring" title="Noch keine Läufe in diesem Modus"
              [text]="modeIndex() === 0 ? 'Für Läufe im KI-Modus wird ein API-Schlüssel des KI-Anbieters benötigt (AI_MODE=real, siehe README).' : 'Starten Sie oben eine Evaluation.'" />
          } @else {
            <div class="table-wrap">
              <table mat-table [dataSource]="list" aria-label="Evaluationsläufe">
                <ng-container matColumnDef="started">
                  <th mat-header-cell *matHeaderCellDef>Zeitpunkt</th>
                  <td mat-cell *matCellDef="let r">{{ r.startedAt | date: 'dd.MM.yyyy, HH:mm' }}</td>
                </ng-container>
                <ng-container matColumnDef="model">
                  <th mat-header-cell *matHeaderCellDef>Modell / Prompt</th>
                  <td mat-cell *matCellDef="let r">{{ r.provider }}/{{ r.model }}<div class="muted small">{{ r.promptVersion }} · Datensatz {{ r.datasetVersion }}</div></td>
                </ng-container>
                <ng-container matColumnDef="split">
                  <th mat-header-cell *matHeaderCellDef>Teil</th>
                  <td mat-cell *matCellDef="let r">{{ r.split }}</td>
                </ng-container>
                <ng-container matColumnDef="status">
                  <th mat-header-cell *matHeaderCellDef>Status</th>
                  <td mat-cell *matCellDef="let r">
                    @switch (r.status) {
                      @case ('RUNNING') { <span class="chip info">läuft {{ r.completedCases }}/{{ r.totalCases }}</span> }
                      @case ('COMPLETED') { <span class="chip success">abgeschlossen</span> }
                      @default { <span class="chip danger">abgebrochen</span> }
                    }
                  </td>
                </ng-container>
                <ng-container matColumnDef="category">
                  <th mat-header-cell *matHeaderCellDef>Kategorie</th>
                  <td mat-cell *matCellDef="let r">{{ pct(r.metrics?.categoryAccuracy) }}</td>
                </ng-container>
                <ng-container matColumnDef="answerability">
                  <th mat-header-cell *matHeaderCellDef>Antwortbarkeit</th>
                  <td mat-cell *matCellDef="let r">{{ pct(r.metrics?.answerabilityAgreement) }}</td>
                </ng-container>
                <ng-container matColumnDef="sources">
                  <th mat-header-cell *matHeaderCellDef>Erw. Quellen gefunden</th>
                  <td mat-cell *matCellDef="let r">{{ pct(r.metrics?.sourceRecall) }}</td>
                </ng-container>
                <ng-container matColumnDef="citations">
                  <th mat-header-cell *matHeaderCellDef>Formal gültige Zitate</th>
                  <td mat-cell *matCellDef="let r">{{ pct(r.metrics?.citationValidity) }}</td>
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
    .top-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
    @media (max-width: 900px) { .top-grid { grid-template-columns: 1fr; } }
    .big { font-size: 1.6rem; font-weight: 700; margin: 0 0 4px; color: var(--sp-navy-900); }
    .big .muted { font-size: 0.95rem; font-weight: 500; }
    .small { font-size: 0.8rem; }
    .mode-note { padding-bottom: 0; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; min-width: 860px; }
  `,
})
export class EvaluationListPage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);
  protected readonly auth = inject(AuthService);
  protected readonly pct = pct;

  protected readonly columns = ['started', 'model', 'split', 'status', 'category', 'answerability', 'sources', 'citations'];
  protected readonly split = signal<'DEV' | 'TEST' | 'ALL'>('TEST');
  protected readonly modeIndex = signal(this.auth.isDemoMode() ? 1 : 0);
  protected readonly starting = signal(false);
  protected readonly runs = signal<EvalRunListItem[] | null>(null);
  protected readonly hasRunning = signal(false);
  private readonly refresh = signal(0);

  protected readonly dataset = toSignal(this.api.dataset().pipe(catchError(() => of<DatasetSummary | null>(null))), { initialValue: null });

  constructor() {
    combineLatest([toObservable(this.modeIndex), toObservable(this.refresh)])
      .pipe(
        switchMap(([index]) => {
          this.runs.set(null);
          const fetch = () => this.api.evalRuns(index === 0 ? 'REAL' : 'DEMO');
          return fetch().pipe(
            expand((list) => (list.some((r) => r.status === 'RUNNING') ? timer(1500).pipe(switchMap(fetch)) : EMPTY)),
            catchError((e) => {
              this.notify.error(e);
              return of([] as EvalRunListItem[]);
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((list) => {
        this.runs.set(list);
        this.hasRunning.set(list.some((r) => r.status === 'RUNNING'));
      });
  }

  protected start(): void {
    this.starting.set(true);
    this.api.startEval(this.split()).subscribe({
      next: (run) => {
        this.starting.set(false);
        this.notify.success(`Evaluation gestartet (${run.totalCases} Fälle).`);
        this.modeIndex.set(run.mode === 'REAL' ? 0 : 1);
        this.refresh.update((n) => n + 1);
      },
      error: (e) => {
        this.starting.set(false);
        this.notify.error(e);
      },
    });
  }

  protected open(run: EvalRunListItem): void {
    void this.router.navigate(['/auswertung', run.id]);
  }
}
