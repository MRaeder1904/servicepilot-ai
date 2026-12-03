import { Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ANSWERABILITY_LABELS, CATEGORY_LABELS, INQUIRY_STATUS_LABELS, VERSION_STATUS_LABELS } from '../core/labels';
import { Answerability, Category, InquiryStatus, VersionStatus } from '../core/models';

/** Empty / informational state with icon, title and optional projected actions. */
@Component({
  selector: 'app-empty-state',
  imports: [MatIconModule],
  template: `
    <div class="empty" role="status">
      <mat-icon aria-hidden="true">{{ icon() }}</mat-icon>
      <h2>{{ title() }}</h2>
      @if (text()) {
        <p>{{ text() }}</p>
      }
      <div class="actions"><ng-content /></div>
    </div>
  `,
  styles: `
    .empty { text-align: center; padding: 40px 20px; color: var(--sp-text-muted); }
    .empty .mat-icon { font-size: 40px; width: 40px; height: 40px; color: #8ea0bb; }
    h2 { margin: 12px 0 4px; font-size: 1.05rem; color: var(--sp-text); font-weight: 600; }
    p { margin: 0 auto; max-width: 460px; line-height: 1.5; }
    .actions { margin-top: 16px; display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
  `,
})
export class EmptyStateComponent {
  readonly icon = input('inbox');
  readonly title = input.required<string>();
  readonly text = input<string>('');
}

@Component({
  selector: 'app-inquiry-status',
  imports: [MatIconModule],
  template: `<span class="chip" [class]="tone()"><mat-icon aria-hidden="true">{{ icon() }}</mat-icon>{{ label() }}</span>`,
})
export class InquiryStatusChip {
  readonly status = input.required<InquiryStatus>();
  protected readonly label = computed(() => INQUIRY_STATUS_LABELS[this.status()]);
  protected readonly tone = computed(() => ({ NEW: 'chip neutral', IN_REVIEW: 'chip info', APPROVED: 'chip success', DONE: 'chip done' })[this.status()]);
  protected readonly icon = computed(() => ({ NEW: 'mark_email_unread', IN_REVIEW: 'rate_review', APPROVED: 'verified', DONE: 'done_all' })[this.status()]);
}

@Component({
  selector: 'app-answerability',
  imports: [MatIconModule],
  template: `<span class="chip" [class]="tone()"><mat-icon aria-hidden="true">{{ icon() }}</mat-icon>{{ label() }}</span>`,
})
export class AnswerabilityChip {
  readonly value = input.required<Answerability>();
  protected readonly label = computed(() => ANSWERABILITY_LABELS[this.value()]);
  protected readonly tone = computed(() => ({ SUFFICIENT: 'chip success', PARTIAL: 'chip warning', INSUFFICIENT: 'chip danger' })[this.value()]);
  protected readonly icon = computed(() => ({ SUFFICIENT: 'task_alt', PARTIAL: 'rule', INSUFFICIENT: 'help' })[this.value()]);
}

@Component({
  selector: 'app-category',
  template: `<span class="chip neutral">{{ label() }}</span>`,
})
export class CategoryChip {
  readonly value = input.required<Category>();
  protected readonly label = computed(() => CATEGORY_LABELS[this.value()]);
}

@Component({
  selector: 'app-version-status',
  imports: [MatIconModule],
  template: `<span class="chip" [class]="tone()" role="status"><mat-icon aria-hidden="true" [class.spin]="busy()">{{ icon() }}</mat-icon>{{ label() }}</span>`,
  styles: `
    .spin { animation: spin 1.2s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  `,
})
export class VersionStatusChip {
  readonly status = input.required<VersionStatus>();
  protected readonly label = computed(() => VERSION_STATUS_LABELS[this.status()]);
  protected readonly busy = computed(() => this.status() === 'PENDING' || this.status() === 'PROCESSING');
  protected readonly tone = computed(() => ({ PENDING: 'chip info', PROCESSING: 'chip info', READY: 'chip success', FAILED: 'chip danger' })[this.status()]);
  protected readonly icon = computed(() => ({ PENDING: 'progress_activity', PROCESSING: 'progress_activity', READY: 'check_circle', FAILED: 'error' })[this.status()]);
}
