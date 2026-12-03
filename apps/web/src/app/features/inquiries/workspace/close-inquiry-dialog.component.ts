import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { firstValueFrom } from 'rxjs';
import { InquiryResolution } from '../../../core/models';

export interface CloseInquiryData {
  /** An approved reply exists – only then "answered" can be chosen. */
  canCloseAsAnswered: boolean;
  fromEmail: boolean;
}

export interface CloseInquiryResult {
  resolution: InquiryResolution;
  note: string | null;
}

/** Asks how the inquiry was finished. Nothing is sent – closing only changes the status. */
@Component({
  selector: 'app-close-inquiry-dialog',
  imports: [MatDialogModule, MatButtonModule, MatRadioModule, MatFormFieldModule, MatInputModule, FormsModule],
  template: `
    <h2 mat-dialog-title>Anfrage als erledigt markieren</h2>
    <mat-dialog-content>
      <mat-radio-group class="options" [ngModel]="resolution()" (ngModelChange)="resolution.set($event)" aria-label="Art des Abschlusses">
        <mat-radio-button value="ANSWERED" [disabled]="!data.canCloseAsAnswered">
          <strong>Beantwortet</strong>
          <span class="hint">
            {{ data.canCloseAsAnswered ? 'Die freigegebene Antwort wurde versendet bzw. übermittelt.' : 'Erst nach einer Freigabe möglich.' }}
          </span>
        </mat-radio-button>
        <mat-radio-button value="NO_ANSWER">
          <strong>Ohne Antwort erledigt</strong>
          <span class="hint">Keine Antwort nötig, z. B. Dank des Kunden, Werbung, Fehlläufer, doppelte Anfrage.</span>
        </mat-radio-button>
      </mat-radio-group>
      <mat-form-field class="note">
        <mat-label>Notiz (optional)</mat-label>
        <textarea matInput rows="2" maxlength="500" [ngModel]="note()" (ngModelChange)="note.set($event)"></textarea>
        <mat-hint align="end">{{ note().length }}/500</mat-hint>
      </mat-form-field>
      <p class="info">
        Es wird nichts versendet; die Anfrage ist danach schreibgeschützt und lässt sich wieder öffnen.
        @if (data.fromEmail) {
          Schreibt der Kunde erneut, wird sie automatisch wieder geöffnet.
        }
      </p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button [mat-dialog-close]="null">Abbrechen</button>
      <button mat-flat-button [mat-dialog-close]="result()" cdkFocusInitial>Als erledigt markieren</button>
    </mat-dialog-actions>
  `,
  styles: `
    .options { display: grid; gap: 8px; margin-bottom: 16px; }
    .options strong { display: block; }
    .hint { display: block; font-size: 0.85rem; color: var(--sp-text-muted); line-height: 1.4; }
    .note { width: 100%; }
    .info { margin: 4px 0 0; font-size: 0.88rem; line-height: 1.45; color: var(--sp-text-muted); }
  `,
})
export class CloseInquiryDialogComponent {
  protected readonly data = inject<CloseInquiryData>(MAT_DIALOG_DATA);
  protected readonly resolution = signal<InquiryResolution>(this.data.canCloseAsAnswered ? 'ANSWERED' : 'NO_ANSWER');
  protected readonly note = signal('');

  protected result(): CloseInquiryResult {
    const note = this.note().trim();
    return { resolution: this.resolution(), note: note || null };
  }
}

export function askCloseInquiry(dialog: MatDialog, data: CloseInquiryData): Promise<CloseInquiryResult | null> {
  return firstValueFrom(dialog.open(CloseInquiryDialogComponent, { data, width: '520px', autoFocus: 'dialog' }).afterClosed()).then(
    (r: CloseInquiryResult | null | undefined) => r ?? null,
  );
}
