import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ADMIN, createInquiry, login, SUPPORT, unique } from './helpers';

const scanPdf = readFileSync(path.join(import.meta.dirname, '../fixtures/scan-ohne-text.pdf'));

test('1 · Anmeldung mit einem Demo-Zugang', async ({ page }) => {
  await login(page, SUPPORT);
  await expect(page.getByRole('heading', { name: 'Kundenanfragen' })).toBeVisible();
  await expect(page.getByText('Demomodus').first()).toBeVisible();
  // SUPPORT sees no admin navigation
  await expect(page.getByRole('link', { name: 'Wissensbasis' })).toHaveCount(0);
});

test('2 · Wissensdokument bereitstellen und Verarbeitungsstatus sehen', async ({ page }) => {
  await login(page, ADMIN);
  await page.getByRole('link', { name: 'Wissensbasis' }).click();
  await expect(page.getByRole('heading', { name: 'Wissensbasis' })).toBeVisible();

  // Valid Markdown document -> processed and searchable
  const title = unique('E2E Fahrradkeller');
  await page.getByRole('button', { name: 'Dokument hochladen' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'fahrradkeller.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Fahrradkeller\n\nDer Fahrradkeller wird jeden ersten Montag im Monat gereinigt. Bitte stellen Sie Fahrräder ordentlich in die Ständer.'),
  });
  await page.getByLabel('Titel').fill(title);
  await page.getByRole('button', { name: 'Hochladen', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row.getByText('Bereit')).toBeVisible();
  await expect(row.getByText(/v1 · 1 Abschnitte/)).toBeVisible();

  // Scanned PDF without text layer -> understandable error
  const scanTitle = unique('E2E Scan');
  await page.getByRole('button', { name: 'Dokument hochladen' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: scanPdf });
  await page.getByLabel('Titel').fill(scanTitle);
  await page.getByRole('button', { name: 'Hochladen', exact: true }).click();
  const scanRow = page.getByRole('row').filter({ hasText: scanTitle });
  await expect(scanRow.getByText('Fehlgeschlagen')).toBeVisible();
  await expect(scanRow.getByText(/keine auslesbare Textebene/)).toBeVisible();

  // Keep the shared demo knowledge base clean: archive both test documents.
  for (const t of [title, scanTitle]) {
    await page.getByRole('link', { name: t }).click();
    await page.getByRole('button', { name: 'Archivieren' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archivieren' }).click();
    await expect(page.getByText('Archivierte Dokumente werden bei der Suche nicht berücksichtigt.')).toBeVisible();
    await page.getByRole('link', { name: 'Wissensbasis' }).first().click();
  }
});

test.describe.serial('Anfrage bis zur Freigabe', () => {
  let inquiryUrl = '';
  const marker = unique('Freigabe-Marker');

  test('3 · Anfrage erfassen und Analyse starten', async ({ page }) => {
    await login(page, SUPPORT);
    await createInquiry(page, unique('E2E Pizzakarton'), 'In welche Tonne gehören Pizzakartons? Bei uns im Haus wird darüber gestritten.');
    inquiryUrl = page.url().split('?')[0]!;
    await expect(page.locator('app-inquiry-status')).toContainText('In Prüfung');
    await expect(page.getByLabel('Antwortentwurf bearbeiten')).toHaveValue(/Pizzakarton/);
    await expect(page.getByText('Allgemeine Servicefrage')).toBeVisible();
  });

  test('4 · Antwortentwurf und echte Quellenanzeige öffnen', async ({ page }) => {
    await login(page, SUPPORT);
    await page.goto(inquiryUrl);
    await expect(page.getByRole('heading', { name: /Belegte Aussagen/ })).toBeVisible();
    await page.getByRole('button', { name: /Quelle Mülltrennung und Entsorgung/ }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Mülltrennung und Entsorgung' })).toBeVisible();
    await expect(dialog.getByText('Fundstelle')).toBeVisible();
    await expect(dialog.getByText(/Z\. \d+–\d+/)).toBeVisible();
    await expect(dialog.locator('blockquote')).toContainText('Pizzakartons und andere Pappverpackungen gehören in die blaue Tonne');
    await expect(dialog.locator('mark.quote').first()).toBeVisible();
    await dialog.getByRole('button', { name: 'Schließen' }).click();
  });

  test('5 · Entwurf bearbeiten und speichern', async ({ page }) => {
    await login(page, SUPPORT);
    await page.goto(inquiryUrl);
    const editor = page.getByLabel('Antwortentwurf bearbeiten');
    await editor.fill(`${await editor.inputValue()}\n\n${marker}`);
    await expect(page.getByText('Ungespeicherte Änderungen')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Freigeben' })).toBeDisabled();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByText(/Entwurf gespeichert \(Revision 2\)/)).toBeVisible();
    await expect(page.getByText('Ungespeicherte Änderungen')).toHaveCount(0);
  });

  test('6 · Seite neu laden und gespeicherte Änderungen prüfen', async ({ page }) => {
    await login(page, SUPPORT);
    await page.goto(inquiryUrl);
    await page.reload();
    await expect(page.getByLabel('Antwortentwurf bearbeiten')).toHaveValue(new RegExp(marker));
    await expect(page.getByText(/Revision 2 · zuletzt geändert/)).toBeVisible();
    await page.getByRole('radio', { name: 'Vergleich' }).click();
    await expect(page.locator('app-diff-view ins').filter({ hasText: marker })).toBeVisible();
  });

  test('7 · Entwurf freigeben und die freigegebene Fassung wiederfinden', async ({ page }) => {
    await login(page, SUPPORT);
    await page.goto(inquiryUrl);
    await page.getByRole('button', { name: 'Freigeben' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Freigeben' }).click();
    await expect(page.getByText('Antwort freigegeben', { exact: true })).toBeVisible();
    await expect(page.getByText(/von Demo-Support \(Revision 2\)/)).toBeVisible();

    // The exact approved text is stored and visible in the history after a reload.
    await page.reload();
    await page.getByRole('button', { name: /Verlauf, Revisionen und Freigaben/ }).click();
    const approval = page.locator('details.approval').first();
    await approval.locator('summary').click();
    await expect(approval).toContainText('Revision 2');
    await expect(approval.locator('pre')).toContainText(marker);

    await page.goto('/anfragen');
    await page.getByRole('radio', { name: 'Freigegeben' }).click();
    await expect(page.getByRole('link', { name: /E2E Pizzakarton/ }).first()).toBeVisible();
  });
});

test('8 · Anfrage ohne passende Wissensgrundlage verständlich behandeln', async ({ page }) => {
  await login(page, SUPPORT);
  await createInquiry(page, unique('E2E Astronomie'), 'Wie viele Monde hat der Planet Jupiter und wie heißt der größte davon?');
  await expect(page.getByText('Keine passende Wissensgrundlage', { exact: true })).toBeVisible();
  await expect(page.getByText('Unzureichende Grundlage')).toBeVisible();
  await expect(page.getByLabel('Antwortentwurf bearbeiten')).toHaveValue(/keine gesicherten Informationen/);
});

test('9 · Admin-Funktionen sind für SUPPORT auch per direktem API-Aufruf gesperrt', async ({ page }) => {
  await login(page, SUPPORT);
  // Same browser session (cookies) – direct API calls bypassing the UI.
  for (const url of ['/api/system/config', '/api/documents', '/api/evaluation/runs']) {
    const res = await page.request.get(url);
    expect(res.status(), url).toBe(403);
    expect((await res.json()).code).toBe('FORBIDDEN');
  }
  const csrf = (await page.context().cookies()).find((c) => c.name === 'sp_csrf')!.value;
  const start = await page.request.post('/api/evaluation/runs', { data: { split: 'TEST' }, headers: { 'X-CSRF-Token': csrf } });
  expect(start.status()).toBe(403);
  const upload = await page.request.post('/api/documents', {
    headers: { 'X-CSRF-Token': csrf },
    multipart: { title: 'Unerlaubt', category: 'ALLGEMEIN', file: { name: 'x.md', mimeType: 'text/markdown', buffer: Buffer.from('# x') } },
  });
  expect(upload.status()).toBe(403);

  // The frontend route guard redirects as well (convenience only).
  await page.goto('/einstellungen');
  await expect(page).toHaveURL(/\/anfragen$/);
});

test('11 · Anfrage ohne Antwort als erledigt markieren und wieder öffnen', async ({ page }) => {
  await login(page, SUPPORT);
  const subject = unique('E2E Werbung');
  await createInquiry(page, subject, 'Sonderangebot: neue Heizkörper zum halben Preis, nur diese Woche!');
  await expect(page.getByLabel('Antwortentwurf bearbeiten')).toBeVisible();

  // Close: "answered" needs an approval, so only "no answer needed" is possible here.
  await page.getByRole('button', { name: 'Als erledigt markieren' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio', { name: /Beantwortet/ })).toBeDisabled();
  await expect(dialog.getByRole('radio', { name: /Ohne Antwort erledigt/ })).toBeChecked();
  await expect(dialog).toContainText('Es wird nichts versendet');
  await dialog.getByLabel('Notiz (optional)').fill('Werbung, keine Antwort nötig');
  await dialog.getByRole('button', { name: 'Als erledigt markieren' }).click();

  const done = page.getByRole('status').filter({ hasText: 'Erledigt – Ohne Antwort erledigt' });
  await expect(done).toContainText('von Demo-Support');
  await expect(done).toContainText('Werbung, keine Antwort nötig');
  await expect(page.locator('app-inquiry-status')).toContainText('Erledigt');
  // Read-only while done: no editor, no new analysis, no saving.
  await expect(page.getByLabel('Entwurf (schreibgeschützt)')).toBeVisible();
  await expect(page.getByLabel('Antwortentwurf bearbeiten')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Erneut analysieren' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Speichern' })).toHaveCount(0);

  // The list shows open inquiries by default; the done one is under "Erledigt".
  await page.getByRole('link', { name: 'Alle Anfragen' }).click();
  await expect(page.getByRole('radio', { name: 'Offen' })).toBeChecked();
  await page.getByLabel('Suchen').fill(subject);
  await expect(page.getByText('Keine Treffer', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Erledigt' }).click();
  const row = page.getByRole('row').filter({ hasText: subject });
  await expect(row).toContainText('Ohne Antwort erledigt');
  await row.getByRole('link', { name: subject }).click();

  // Reopen: editing works again, the history records both steps.
  await page.getByRole('button', { name: 'Wieder öffnen' }).click();
  await expect(page.getByText('Anfrage wieder geöffnet.')).toBeVisible();
  await expect(page.locator('app-inquiry-status')).toContainText('In Prüfung');
  await expect(page.getByLabel('Antwortentwurf bearbeiten')).toBeVisible();
  await page.getByRole('button', { name: /Verlauf, Revisionen und Freigaben/ }).click();
  const events = page.locator('ul.events');
  await expect(events).toContainText('Als erledigt markiert');
  await expect(events).toContainText('Anfrage wieder geöffnet');
});
