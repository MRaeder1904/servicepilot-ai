import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ApiService } from '../../core/api.service';
import { toApiError } from '../../core/http';
import { SystemConfig } from '../../core/models';
import { NotifyService } from '../../core/notify.service';

@Component({
  selector: 'app-settings-page',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule],
  template: `
    <div class="page">
      <header class="page-header">
        <div>
          <h1>Einstellungen</h1>
          <p class="subtitle">Technische Konfiguration und Betriebsmodus (nur lesend – Änderungen erfolgen über die Umgebungsvariablen).</p>
        </div>
        <div class="actions">
          <a mat-stroked-button href="/api/docs" target="_blank" rel="noopener"><mat-icon>api</mat-icon> API-Dokumentation (OpenAPI)</a>
        </div>
      </header>
      @if (error()) { <div class="callout danger" role="alert"><mat-icon>error</mat-icon><p>{{ error() }}</p></div> }
      @if (config(); as c) {
        <div class="grid">
          <section class="card card-pad">
            <h2 class="section-title">Betriebsmodus</h2>
            @if (c.mode === 'DEMO') {
              <div class="callout demo"><mat-icon>science</mat-icon><p><strong>Demomodus</strong>Keine externen KI-Aufrufe. Retrieval per PostgreSQL-Volltextsuche, Antworten werden regelbasiert simuliert.</p></div>
            } @else {
              <div class="callout info"><mat-icon>auto_awesome</mat-icon><p><strong>KI-Modus</strong>Embeddings, Vektorsuche und Modellantworten über {{ c.provider?.label ?? 'den konfigurierten KI-Anbieter' }}. Bei Fehlern erfolgt kein Rückfall auf die Simulation oder einen anderen Anbieter.</p></div>
            }
            <dl>
              <dt>Generierung</dt><dd>{{ c.generation.provider }} / {{ c.generation.model }}</dd>
              <dt>Promptversion</dt><dd>{{ c.generation.promptVersion }}</dd>
              @if (c.provider; as p) {
                <dt>Anbieter</dt><dd>{{ p.label }}</dd>
                <dt>API-Schlüssel</dt><dd>{{ p.apiKeyConfigured ? 'konfiguriert (nur im Backend)' : 'fehlt' }}</dd>
                <dt>{{ p.reasoningLabel }}</dt><dd>{{ p.reasoningSetting ?? 'Standard des Modells' }}</dd>
                <dt>Speicherung beim Anbieter</dt><dd>{{ p.providerStorage }}</dd>
                <dt>Timeout / Wiederholungen</dt><dd>{{ p.timeoutMs / 1000 }} s / {{ p.maxRetries }}</dd>
              }
            </dl>
          </section>

          <section class="card card-pad">
            <h2 class="section-title">Retrieval</h2>
            <dl>
              <dt>Verfahren</dt><dd>{{ c.retrieval.search }}</dd>
              <dt>Anzahl Abschnitte (Top-K)</dt><dd>{{ c.retrieval.topK }}</dd>
              <dt>Schwelle</dt><dd>{{ c.mode === 'REAL' ? 'Kosinusähnlichkeit ≥ ' + c.retrieval.minSimilarity : 'Volltext-Rang ≥ ' + c.retrieval.minFtsRank }}</dd>
            </dl>
            @if (c.embedding; as e) {
              <h3 class="section-title sub">Embedding-Raum</h3>
              <dl>
                <dt>Modell</dt><dd>{{ e.provider }} / {{ e.model }} ({{ e.dimension }} Dim.)</dd>
                <dt>Vorverarbeitung</dt><dd>{{ e.space?.preprocessingVersion }} · {{ e.space?.inputFormatVersion }}</dd>
                <dt>Indexiert</dt><dd>{{ e.embeddedChunks }} von {{ e.searchableChunks }} durchsuchbaren Abschnitten</dd>
              </dl>
              @if (e.embeddedChunks < e.searchableChunks) {
                <div class="callout warning"><mat-icon>warning</mat-icon><p>Nicht alle Abschnitte haben ein Embedding im aktuellen Raum. Fehlende Abschnitte sind in der Vektorsuche nicht auffindbar.</p></div>
              }
              <button mat-flat-button (click)="reindex()" [disabled]="indexing()"><mat-icon>sync</mat-icon> Fehlende Embeddings erzeugen</button>
              @if (indexing()) { <mat-progress-bar mode="indeterminate" /> }
            } @else {
              <p class="muted small">Embeddings werden nur im KI-Modus erzeugt – nach dem Wechsel automatisch beim Start der API (manuell: <span class="mono">npm run index:real</span>).</p>
            }
          </section>

          <section class="card card-pad">
            <h2 class="section-title">Dokumentverarbeitung</h2>
            <dl>
              <dt>Abschnittsgröße / Überlappung</dt><dd>{{ c.processing.chunkSize }} / {{ c.processing.chunkOverlap }} Zeichen</dd>
              <dt>Vorverarbeitung</dt><dd>{{ c.processing.preprocessingVersion }}</dd>
              <dt>Max. Dateigröße</dt><dd>{{ c.processing.uploadMaxBytes / 1024 / 1024 }} MB</dd>
            </dl>
          </section>

          <section class="card card-pad">
            <h2 class="section-title">Evaluation & Kosten</h2>
            <dl>
              <dt>Datensatz</dt><dd>{{ c.evaluation.datasetVersion }}</dd>
              <dt>Preise (USD / 1 Mio. Token)</dt>
              <dd>
                @if (c.pricing.inputPerMTok !== null && c.pricing.outputPerMTok !== null) {
                  Eingabe {{ c.pricing.inputPerMTok }} · gecacht {{ c.pricing.cachedInputPerMTok ?? '–' }} · Cache-Schreiben {{ c.pricing.cacheWritePerMTok ?? '–' }} · Ausgabe {{ c.pricing.outputPerMTok }}
                } @else { nicht konfiguriert – Kosten „nicht verfügbar“ }
              </dd>
              <dt>Embedding-Preis</dt><dd>{{ c.pricing.embeddingPerMTok ?? 'nicht konfiguriert' }}</dd>
              <dt>Preisquelle</dt><dd>{{ c.pricing.source ?? '–' }}</dd>
            </dl>
          </section>

          <section class="card card-pad">
            <h2 class="section-title">Sicherheit</h2>
            <dl>
              <dt>Demo-Zugänge</dt><dd>{{ c.security.demoAccountsEnabled ? 'aktiviert (nur für Vorführungen)' : 'deaktiviert' }}</dd>
              <dt>Sitzungsdauer</dt><dd>{{ c.security.sessionTtlHours }} Stunden</dd>
              <dt>Secure-Cookies</dt><dd>{{ c.security.cookieSecure ? 'ja' : 'nein (lokaler Betrieb ohne HTTPS)' }}</dd>
            </dl>
          </section>

          <section class="card card-pad">
            <h2 class="section-title">Datenbestand</h2>
            <dl>
              <dt>Dokumente (durchsuchbar)</dt><dd>{{ c.counts['documents'] }} ({{ c.counts['searchable_documents'] }})</dd>
              <dt>Versionen in Verarbeitung / fehlgeschlagen</dt><dd>{{ c.counts['versions_in_progress'] }} / {{ c.counts['versions_failed'] }}</dd>
              <dt>Abschnitte / Embeddings</dt><dd>{{ c.counts['chunks'] }} / {{ c.counts['embeddings'] }}</dd>
              <dt>Anfragen / Analyseläufe</dt><dd>{{ c.counts['inquiries'] }} / {{ c.counts['analysis_runs'] }}</dd>
            </dl>
          </section>
        </div>
        <p class="muted small version">ServicePilot AI {{ c.version }}</p>
      } @else if (!error()) {
        <mat-progress-bar mode="indeterminate" aria-label="Konfiguration wird geladen" />
      }
    </div>
  `,
  styles: `
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 16px; }
    /* Fixed 40/60 split: an auto-sized label column grew with the longest label and squeezed the values. */
    dl { display: grid; grid-template-columns: minmax(110px, 2fr) minmax(0, 3fr); gap: 6px 16px; margin: 0 0 12px; }
    dt { color: var(--sp-text-muted); font-size: 0.85rem; }
    dd { margin: 0; font-weight: 550; overflow-wrap: break-word; }
    .callout { margin-bottom: 12px; }
    .sub { margin-top: 16px; }
    .small { font-size: 0.85rem; }
    .version { margin-top: 16px; }
  `,
})
export class SettingsPage {
  private readonly api = inject(ApiService);
  private readonly notify = inject(NotifyService);
  protected readonly config = signal<SystemConfig | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly indexing = signal(false);

  constructor() {
    this.load();
  }

  private load(): void {
    this.api.systemConfig().subscribe({ next: (c) => this.config.set(c), error: (e) => this.error.set(toApiError(e).message) });
  }

  protected reindex(): void {
    this.indexing.set(true);
    this.api.reindex().subscribe({
      next: (r) => {
        this.indexing.set(false);
        this.notify.success(`${r.indexed} Abschnitte indexiert.`);
        this.load();
      },
      error: (e) => {
        this.indexing.set(false);
        this.notify.error(e);
      },
    });
  }
}
