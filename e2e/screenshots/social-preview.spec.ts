import { test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Social preview for GitHub/LinkedIn (1280×640, GitHub: Settings → Social preview).
 * Built from the workspace screenshot, so it runs after readme-screenshots.spec.ts
 * (alphabetical order: "readme-…" before "social-…") and needs no running app itself.
 */
const DOCS = path.join(import.meta.dirname, '../../docs');

test('Vorschaubild für GitHub und LinkedIn', async ({ page }) => {
  const shot = readFileSync(path.join(DOCS, 'screenshots/arbeitsbereich.png')).toString('base64');
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.setContent(`<!doctype html>
<html lang="de"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1280px; height: 640px; overflow: hidden; font-family: 'Segoe UI', system-ui, sans-serif;
         background: linear-gradient(135deg, #0f2444 0%, #14305a 55%, #1d4078 100%); color: #fff; position: relative; }
  .text { position: absolute; left: 72px; top: 64px; width: 520px; }
  .chip { display: inline-block; font-size: 17px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase;
          color: #dbe5f4; border: 1px solid rgba(219, 229, 244, .45); border-radius: 999px; padding: 5px 14px; }
  h1 { font-size: 68px; font-weight: 700; letter-spacing: -.02em; margin-top: 22px; line-height: 1.05; }
  .sub { font-size: 25px; color: #dbe5f4; margin-top: 14px; line-height: 1.3; }
  ul { list-style: none; padding: 0; margin-top: 34px; }
  li { font-size: 21px; line-height: 1.35; margin-bottom: 14px; padding-left: 34px; position: relative; color: #eef3fa; }
  li::before { content: ''; position: absolute; left: 2px; top: 6px; width: 17px; height: 17px; border-radius: 50%;
               background: #5fbf8a; box-shadow: inset 0 0 0 5px #1c6b44; }
  .stack { position: absolute; left: 72px; bottom: 52px; font-size: 18px; color: #b9c8e0; letter-spacing: .01em; }
  .frame { position: absolute; left: 640px; top: 72px; width: 780px; border-radius: 14px; overflow: hidden;
           background: #f5f7fb; box-shadow: 0 30px 60px rgba(0, 0, 0, .45), 0 0 0 1px rgba(255, 255, 255, .12); }
  .bar { height: 30px; background: #e2e7ef; display: flex; align-items: center; gap: 8px; padding-left: 14px; }
  .bar i { width: 11px; height: 11px; border-radius: 50%; background: #cdd5e1; display: block; }
  .frame img { display: block; width: 100%; }
</style></head><body>
  <div class="text">
    <span class="chip">Portfolio-Projekt</span>
    <h1>ServicePilot AI</h1>
    <p class="sub">KI-Support-Copilot für eine (fiktive) Immobilienverwaltung</p>
    <ul>
      <li>Antwortentwürfe mit wörtlich geprüften Quellenzitaten</li>
      <li>RAG mit PostgreSQL + pgvector</li>
      <li>Gemini oder OpenAI – Demomodus ohne Schlüssel</li>
      <li>Freigabe durch Mitarbeitende, kein Autoversand</li>
    </ul>
  </div>
  <p class="stack">Angular 22 · NestJS 12 · PostgreSQL 18 · Docker Compose</p>
  <div class="frame"><div class="bar"><i></i><i></i><i></i></div><img src="data:image/png;base64,${shot}" alt=""></div>
</body></html>`);
  await page.locator('img').evaluate((img: HTMLImageElement) => img.decode());
  await page.screenshot({ path: path.join(DOCS, 'social-preview.png'), animations: 'disabled' });
});
