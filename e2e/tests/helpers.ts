import { expect, Page } from '@playwright/test';

/** Demo accounts (only exist when DEMO_ACCOUNTS_ENABLED=true). Passwords come from .env / .env.example. */
export const SUPPORT = {
  email: 'support@servicepilot.demo',
  password: process.env.E2E_SUPPORT_PASSWORD ?? process.env.DEMO_SUPPORT_PASSWORD ?? 'Demo-Support-2026!',
};
export const ADMIN = {
  email: 'admin@servicepilot.demo',
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.DEMO_ADMIN_PASSWORD ?? 'Demo-Admin-2026!',
};

export async function login(page: Page, account: { email: string; password: string }): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('E-Mail-Adresse').fill(account.email);
  await page.getByLabel('Passwort', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page).toHaveURL(/\/anfragen$/);
}

/** Unique marker so tests can run repeatedly against the same (persistent) database. */
export const unique = (prefix: string) => `${prefix} ${Date.now().toString(36)}`;

export async function createInquiry(page: Page, subject: string, message: string): Promise<string> {
  await page.goto('/anfragen/neu');
  await page.getByLabel('Betreff').fill(subject);
  await page.getByLabel('Nachricht der Kundin / des Kunden').fill(message);
  await page.getByLabel('Gebäude (optional)').fill('Lindenstraße 12');
  await page.getByLabel('Wohnung (optional)').fill('2. OG links');
  await page.getByRole('button', { name: 'Speichern und Analyse starten' }).click();
  await expect(page).toHaveURL(/\/anfragen\/[0-9a-f-]{36}/);
  return page.url().split('/').pop()!.split('?')[0]!;
}
