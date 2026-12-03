# ServicePilot AI

[![CI](https://github.com/MRaeder1904/servicepilot-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/MRaeder1904/servicepilot-ai/actions/workflows/ci.yml)

KI-Support-Copilot für eine **fiktive** Immobilienverwaltung („Musterhaus Immobilienverwaltung GmbH“):
ServicePilot analysiert Kundenanfragen, sucht passende Stellen in einer Wissensbasis (RAG) und
schreibt Antwortentwürfe mit **überprüfbaren Quellen**. Mitarbeitende prüfen, bearbeiten und geben
frei – nichts wird automatisch versendet.

Portfolio-Projekt zur Bachelorarbeit „Künstliche Intelligenz in der Kundenkommunikation der
Immobilienwirtschaft“. Alle Personen, Adressen, Telefonnummern (030 23125-xxx) und E-Mail-Domains
(`.example`, `.test`) sind fiktiv.

![Arbeitsbereich: Anfrage, KI-Antwortentwurf und belegte Aussagen mit wörtlichen Zitaten](docs/screenshots/arbeitsbereich.png)

> **English:** AI support copilot for a fictional property management company (Angular 22,
> NestJS 12, PostgreSQL + pgvector). Every statement in a drafted reply cites a verbatim quote that
> the server verifies; staff approve every draft, nothing is sent automatically. Google Gemini or
> OpenAI, plus a demo mode without an API key. UI and docs are in German.

## Was ServicePilot kann

- **Belegte Antworten:** Jede Aussage nennt ein wörtliches Zitat aus der Wissensbasis. Der Server
  prüft es gegen die Quelle und verwirft es, wenn es dort nicht steht. Unbelegte Telefonnummern,
  Fristen oder Zusagen werden markiert.
- **Der Mensch entscheidet:** Entwurf bearbeiten, mit dem Original vergleichen, freigeben, als
  erledigt markieren. Es gibt keinen automatischen Versand.
- **E-Mail-Postfach (optional):** E-Mails werden zu Anfragen, die freigegebene Antwort landet als
  Entwurf im Postfach. Antwortet der Kunde, landet seine E-Mail in derselben Anfrage.
- **Wissensbasis:** PDF, Markdown und Text mit Versionen; Suche mit PostgreSQL + pgvector.
- **KI-Anbieter wählbar:** Google Gemini (Standard) oder OpenAI, dazu ein Demomodus ohne
  API-Schlüssel. Fehler werden angezeigt, nie still durch eine Simulation ersetzt.
- **Ehrliche Evaluation:** 33 Evaluationsfälle, getrennt in DEV (zum Einstellen) und TEST (einmal
  gemessen).

## Schnellstart

Voraussetzungen: Docker (unter Windows/macOS Docker Desktop) und Node.js 24.

```bash
git clone https://github.com/MRaeder1904/servicepilot-ai.git
cd servicepilot-ai
npm start
```

Öffnet **http://localhost:8080** im Demomodus, ohne API-Schlüssel (der erste Start dauert einige
Minuten). Anmeldung:

| Rolle | E-Mail | Passwort |
|---|---|---|
| Support | `support@servicepilot.demo` | `Demo-Support-2026!` |
| Administration | `admin@servicepilot.demo` | `Demo-Admin-2026!` |

Die Demo-Zugänge gibt es nur im ausdrücklich aktivierten Demobetrieb (`DEMO_ACCOUNTS_ENABLED=true`,
so in `.env.example`) – nicht in öffentlich erreichbaren Umgebungen verwenden.

**Mit echter KI** (Gemini, kostenloses Kontingent): Schlüssel unter https://aistudio.google.com/apikey
erstellen, in `.env` `AI_MODE=real` und `GEMINI_API_KEY=…` setzen, erneut `npm start`. Im Free Tier
darf Google Inhalte zur Produktverbesserung nutzen – nur fiktive Daten verwenden. OpenAI, Postfach,
Entwicklung und Tests: [docs/SETUP.md](docs/SETUP.md).

## Gemessene Ergebnisse

Einmalige Messung auf den 13 zurückgehaltenen TEST-Fällen mit Gemini (`gemini-3.5-flash-lite`):

| Kategorie | Antwortbarkeit | Erwartete Quellen gefunden | Formal gültige Zitate |
|---|---|---|---|
| 84,6 % (11/13) | 100 % (13/13) | 100 % | 100 % (26/26) |

Kleine Fallzahl: Ein Fall entspricht 7,7 Prozentpunkten. Ein formal gültiges Zitat belegt die
Herkunft einer Aussage, nicht ihre fachliche Richtigkeit. OpenAI ist nicht live gemessen. Alle Läufe,
Einordnung und bekannte Grenzen: [docs/EVALUATION.md](docs/EVALUATION.md).

## Technik

Angular 22 · NestJS 12 · PostgreSQL 18 + pgvector · Drizzle · Docker Compose · Vitest und Playwright
in GitHub Actions.

## Weitere Dokumentation

- [Funktionen, Screenshots und Zwei-Minuten-Vorführung](docs/FEATURES.md)
- [Einrichtung und Betrieb](docs/SETUP.md) – KI-Anbieter, Postfach, Entwicklung, Tests
- [Evaluation, Ergebnisse und Grenzen](docs/EVALUATION.md)
- [Architektur](docs/ARCHITECTURE.md) – Aufbau, Datenmodell, Entscheidungen, Projektstruktur
- [Projektstand](docs/PROJECT_STATUS.md)

Lizenz: Alle Rechte vorbehalten. Der Quellcode ist als Portfolio-Projekt zur Ansicht veröffentlicht;
eine Lizenz zur Weiterverwendung wird nicht erteilt.
