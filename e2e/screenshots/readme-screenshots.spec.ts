import { expect, Page, test } from '@playwright/test';
import path from 'node:path';
import { ADMIN, login, SUPPORT } from '../tests/helpers';

/**
 * Creates the README screenshots in docs/screenshots against the running stack
 * (`npm start`, then `npm run screenshots`). Shows whatever mode is configured:
 * in REAL mode the analysis is a real model call, in DEMO mode the simulation.
 * Each run creates one new inquiry from the demo samples.
 */
async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0); // no hover states in the picture
  await page.screenshot({
    path: path.join(import.meta.dirname, '../../docs/screenshots', name),
    animations: 'disabled', // finish dialog/ripple animations before capturing
    caret: 'hide',
  });
}

test.describe.serial('README-Screenshots', () => {
  let inquiryUrl = '';

  test('Arbeitsbereich mit Analyse, Entwurf und belegten Aussagen', async ({ page }) => {
    await login(page, SUPPORT);
    await page.goto('/anfragen/neu');
    await page.getByLabel('Demo-Anfrage auswählen (fiktive Daten)').click();
    await page.getByRole('option', { name: 'Wasser tropft von der Badezimmerdecke' }).click();
    await page.getByRole('button', { name: 'Speichern und Analyse starten' }).click();
    await expect(page).toHaveURL(/\/anfragen\/[0-9a-f-]{36}/);
    await expect(page.getByRole('heading', { name: /Belegte Aussagen/ })).toBeVisible();
    inquiryUrl = page.url().split('?')[0]!;
    // Dismiss the 'Analyse abgeschlossen' snackbar so it does not cover the draft.
    await page.locator('mat-snack-bar-container').getByRole('button').click();
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0);
    await shot(page, 'arbeitsbereich.png');
  });

  test('Quellenansicht mit markiertem Zitat', async ({ page }) => {
    await login(page, SUPPORT);
    await page.goto(inquiryUrl);
    await page.getByRole('button', { name: /^Quelle / }).first().click();
    await expect(page.getByRole('dialog').locator('mark.quote').first()).toBeVisible();
    await shot(page, 'quellenansicht.png');
  });

  test('Evaluationslauf', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/auswertung');
    await page.getByRole('table', { name: 'Evaluationsläufe' }).getByRole('row').nth(1).click();
    await expect(page.getByRole('heading', { name: /Evaluationslauf vom/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Automatisch gemessen' })).toBeVisible();
    await shot(page, 'auswertung.png');
  });

  test('Wissensbasis', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/wissensbasis');
    await page.getByRole('radio', { name: 'Aktiv' }).click();
    await expect(page.getByRole('link', { name: 'Hausordnung (Auszug)' })).toBeVisible();
    await shot(page, 'wissensbasis.png');
  });

  test('Einstellungen', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/einstellungen');
    await expect(page.getByRole('heading', { name: 'Betriebsmodus' })).toBeVisible();
    await shot(page, 'einstellungen.png');
  });
});
