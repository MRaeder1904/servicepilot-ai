// Ersteinrichtung: legt .env aus .env.example an, falls noch nicht vorhanden.
import { copyFileSync, existsSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env existiert bereits – unverändert gelassen.');
} else {
  copyFileSync('.env.example', '.env');
  console.log('.env aus .env.example erstellt. Für den echten KI-Modus AI_MODE=real und den Schlüssel des Anbieters setzen (Standard: GEMINI_API_KEY, kostenloses Kontingent).');
}
