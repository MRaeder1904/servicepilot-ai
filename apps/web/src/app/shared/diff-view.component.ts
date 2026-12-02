import { Component, computed, input } from '@angular/core';
import { diffWordsWithSpace } from 'diff';

interface Part {
  value: string;
  kind: 'same' | 'added' | 'removed';
}

/** Word-level comparison of two texts (e.g. original AI draft vs. edited version). */
@Component({
  selector: 'app-diff-view',
  template: `
    <div class="legend muted">
      <span><del>entfernt</del></span>
      <span><ins>hinzugefügt</ins></span>
      <span>{{ stats().added }} Wörter hinzugefügt · {{ stats().removed }} entfernt</span>
    </div>
    @if (identical()) {
      <p class="muted">Keine Unterschiede – die Fassungen sind identisch.</p>
    } @else {
      <div class="diff-text" aria-label="Vergleich der Fassungen">
        @for (part of parts(); track $index) {
          @switch (part.kind) {
            @case ('added') { <ins>{{ part.value }}</ins> }
            @case ('removed') { <del>{{ part.value }}</del> }
            @default { <span>{{ part.value }}</span> }
          }
        }
      </div>
    }
  `,
  styles: `
    .legend { display: flex; gap: 16px; flex-wrap: wrap; font-size: 0.8rem; margin-bottom: 8px; }
    .legend ins { background: #dcf3e4; text-decoration: none; padding: 0 4px; border-radius: 3px; }
    .legend del { background: #fde2e0; padding: 0 4px; border-radius: 3px; }
  `,
})
export class DiffViewComponent {
  readonly before = input.required<string>();
  readonly after = input.required<string>();

  protected readonly parts = computed<Part[]>(() =>
    diffWordsWithSpace(this.before(), this.after()).map((c) => ({
      value: c.value,
      kind: c.added ? 'added' : c.removed ? 'removed' : 'same',
    })),
  );
  protected readonly identical = computed(() => this.before() === this.after());
  protected readonly stats = computed(() => {
    const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
    return {
      added: this.parts().filter((p) => p.kind === 'added').reduce((n, p) => n + words(p.value), 0),
      removed: this.parts().filter((p) => p.kind === 'removed').reduce((n, p) => n + words(p.value), 0),
    };
  });
}
