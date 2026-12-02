import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { catchError, of } from 'rxjs';
import { ApiService } from '../../../core/api.service';
import { AnalysisSource, ChunkDetail, Claim } from '../../../core/models';

export interface SourceDialogData {
  source: AnalysisSource;
  claims: Claim[];
  mode: 'DEMO' | 'REAL';
}

interface Segment {
  text: string;
  highlighted: boolean;
}

/** Shows the exact excerpt of a source with title, version, location and the quoted passages highlighted. */
@Component({
  selector: 'app-source-dialog',
  imports: [MatDialogModule, MatButtonModule, MatIconModule],
  template: `
    <h2 mat-dialog-title>{{ data.source.documentTitle }}</h2>
    <mat-dialog-content>
      <dl class="meta">
        <div><dt>Version</dt><dd>{{ data.source.versionNumber }}{{ data.source.isCurrentVersion ? ' (aktuell)' : ' (inzwischen ersetzt)' }}</dd></div>
        <div><dt>Fundstelle</dt><dd>{{ data.source.location }}</dd></div>
        @if (data.source.heading) {
          <div><dt>Abschnitt</dt><dd>{{ data.source.heading }}</dd></div>
        }
        <div>
          <dt>{{ data.mode === 'REAL' ? 'Ähnlichkeit' : 'Relevanz (Volltext)' }}</dt>
          <dd>{{ (data.source.score * 100).toFixed(0) }} %</dd>
        </div>
        @if (chunk(); as c) {
          <div><dt>Datei</dt><dd class="mono">{{ c.fileName }}</dd></div>
        }
      </dl>
      @if (!data.source.isCurrentVersion) {
        <div class="callout warning"><mat-icon>history</mat-icon><p>Dieser Auszug stammt aus einer älteren Dokumentversion, die zum Zeitpunkt der Analyse aktiv war.</p></div>
      }
      <h3 class="section-title">Auszug aus dem Dokument</h3>
      <blockquote class="excerpt">
        @for (seg of segments(); track $index) {
          @if (seg.highlighted) { <mark class="quote">{{ seg.text }}</mark> } @else { <span>{{ seg.text }}</span> }
        }
      </blockquote>
      @if (validClaims().length > 0) {
        <h3 class="section-title">Aussagen, die sich auf diesen Abschnitt stützen</h3>
        <ul class="claims">
          @for (c of validClaims(); track $index) {
            <li>{{ c.statement }}</li>
          }
        </ul>
        <p class="muted small">
          Markiert sind wörtlich gefundene Zitate. Das belegt die Herkunft – ob die Aussage inhaltlich daraus folgt, prüfen Sie bitte selbst.
        </p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <a mat-button [href]="data.source.downloadUrl" target="_blank" rel="noopener"><mat-icon>open_in_new</mat-icon> Originaldokument öffnen</a>
      <button mat-flat-button mat-dialog-close cdkFocusInitial>Schließen</button>
    </mat-dialog-actions>
  `,
  styles: `
    .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px 16px; margin: 0 0 16px; }
    .meta dt { font-size: 0.75rem; color: var(--sp-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .meta dd { margin: 2px 0 0; font-weight: 600; }
    .excerpt { margin: 0 0 16px; padding: 12px 16px; border-left: 4px solid var(--sp-navy-700); background: var(--sp-navy-50);
      border-radius: 0 8px 8px 0; white-space: pre-wrap; line-height: 1.6; }
    .claims { margin: 0 0 8px; padding-left: 20px; line-height: 1.5; }
    .small { font-size: 0.8rem; }
    .callout { margin-bottom: 12px; }
  `,
})
export class SourceDialogComponent {
  protected readonly data = inject<SourceDialogData>(MAT_DIALOG_DATA);
  private readonly api = inject(ApiService);

  protected readonly chunk = toSignal(this.api.chunk(this.data.source.chunkId).pipe(catchError(() => of<ChunkDetail | null>(null))), {
    initialValue: null,
  });

  protected readonly validClaims = computed(() =>
    this.data.claims.filter((c) => c.sourceId === this.data.source.chunkId && c.status === 'FORMALLY_VALID'),
  );

  /** Highlights quote occurrences (whitespace- and case-insensitive) inside the excerpt. */
  protected readonly segments = computed<Segment[]>(() => {
    const text = this.data.source.content;
    const ranges: [number, number][] = [];
    for (const claim of this.validClaims()) {
      for (const fragment of claim.quote.split(/\s*(?:…|\.\.\.)\s*/).filter((f) => f.trim().length >= 12)) {
        const pattern = fragment
          .trim()
          .replace(/^["„“']+|["„“']+$/g, '')
          .split(/\s+/)
          .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('\\s+');
        const match = new RegExp(pattern, 'i').exec(text);
        if (match) ranges.push([match.index, match.index + match[0].length]);
      }
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const segments: Segment[] = [];
    let pos = 0;
    for (const [start, end] of ranges) {
      if (start < pos) continue;
      if (start > pos) segments.push({ text: text.slice(pos, start), highlighted: false });
      segments.push({ text: text.slice(start, end), highlighted: true });
      pos = end;
    }
    if (pos < text.length) segments.push({ text: text.slice(pos), highlighted: false });
    return segments;
  });
}
