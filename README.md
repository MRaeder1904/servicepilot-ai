# ServicePilot AI

[![CI](https://github.com/MRaeder1904/servicepilot-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/MRaeder1904/servicepilot-ai/actions/workflows/ci.yml)

KI-Support-Copilot für eine **fiktive** Immobilienverwaltung („Musterhaus Immobilienverwaltung GmbH“).
Die Anwendung analysiert Kundenanfragen, findet passende Abschnitte in einer Wissensbasis (RAG)
und erstellt Antwortentwürfe mit **überprüfbaren Quellen**. Mitarbeitende prüfen, bearbeiten und
geben die Entwürfe frei – es wird nichts automatisch versendet.

Portfolio-Projekt im Kontext der Bachelorarbeit „Künstliche Intelligenz in der Kundenkommunikation
der Immobilienwirtschaft“. Alle Personen, Adressen, Telefonnummern (Bereich 030 23125-xxx) und
E-Mail-Domains (`.example`, `.test`) sind fiktiv.

![Arbeitsbereich: Anfrage, KI-Antwortentwurf und belegte Aussagen mit wörtlichen Zitaten](docs/screenshots/arbeitsbereich.png)

> **English summary:** ServicePilot AI is a full-stack AI support copilot for a fictional German
> property management company. It classifies customer inquiries, retrieves relevant passages from a
> knowledge base (RAG with PostgreSQL + pgvector) and drafts replies in which every statement cites a
> verbatim quote that the server verifies. Staff review, edit and approve every draft – nothing is
> sent automatically. Stack: Angular 22, NestJS 12, PostgreSQL 18 + pgvector, Docker Compose; the AI
> provider is switchable (Google Gemini or OpenAI), and a demo mode runs without any API key. An
> evaluation suite with held-out test cases reports only metrics that were actually measured. The UI
> and documentation are in German.

### Auf einen Blick

- **Überprüfbare Antworten:** Jede Aussage im Entwurf nennt ein wörtliches Zitat aus der
  Wissensbasis. Der Server prüft das Zitat gegen den Quellabschnitt und verwirft es, wenn es dort nicht
  steht; nicht belegte Telefonnummern, Fristen oder Zusagen werden als Warnung markiert.
- **RAG mit PostgreSQL + pgvector:** Upload (PDF, Markdown, Text), Extraktion, Chunking und
  Versionen; Embeddings je Modell in eigenen Räumen, exakte Kosinus-Suche.
- **Austauschbarer KI-Anbieter:** Google Gemini (Standard, live geprüft) oder OpenAI per
  Umgebungsvariable, dazu ein Demomodus ohne Schlüssel – ohne stillen Rückfall bei Fehlern.
- **Der Mensch entscheidet:** Mitarbeitende bearbeiten, vergleichen und geben Entwürfe frei; es
  gibt keinen automatischen Versand. Abgeschlossen wird ebenfalls von Hand: *Als erledigt markieren*
  – beantwortet oder ohne Antwort; die Liste zeigt standardmäßig nur offene Anfragen.
- **Postfach-Anbindung (optional):** Ungelesene E-Mails aus einem IMAP-Postfach werden zu Anfragen;
  die freigegebene Antwort landet als **Entwurf** im Postfach. Gesendet wird sie dort von Menschen,
  nicht von ServicePilot. Antwortet der Kunde, landet seine E-Mail im **Verlauf derselben Anfrage**.
- **Ehrliche Evaluation:** 33 Evaluationsfälle mit DEV/TEST-Trennung – eingestellt wird nur auf DEV, TEST
  wird einmal gemessen; im README stehen nur [tatsächlich gemessene Werte](#gemessene-ergebnisse).

Angular 22 · NestJS 12 · PostgreSQL 18 + pgvector · Drizzle · Docker Compose · Unit-, Integrations-
und E2E-Tests (Vitest, Playwright) in GitHub Actions.

### Schnellstart

Voraussetzungen: Docker (unter Windows/macOS Docker Desktop) und Node.js 24.

```bash
git clone https://github.com/MRaeder1904/servicepilot-ai.git
cd servicepilot-ai
npm start
```

Öffnet **http://localhost:8080** im Demomodus (ohne API-Schlüssel). Anmeldung mit
`support@servicepilot.demo` / `Demo-Support-2026!`. Für echte KI-Antworten siehe
[Echten KI-Anbieter einrichten](#echten-ki-anbieter-einrichten-gemini-oder-openai).

---

## Inhalt

1. [Funktionsumfang](#funktionsumfang)
   - [Screenshots](#screenshots)
2. [Architektur](#architektur)
3. [Voraussetzungen](#voraussetzungen)
4. [Lokaler Start](#lokaler-start)
5. [Demo-Zugänge](#demo-zugänge)
6. [Betriebsmodi: DEMO und REAL](#betriebsmodi-demo-und-real)
7. [Echten KI-Anbieter einrichten (Gemini oder OpenAI)](#echten-ki-anbieter-einrichten-gemini-oder-openai)
8. [E-Mail-Postfach anbinden (optional)](#e-mail-postfach-anbinden-optional)
9. [Indexierung der Dokumente](#indexierung-der-dokumente)
10. [Entwicklung](#entwicklung)
11. [Tests und Evaluation](#tests-und-evaluation)
12. [Gemessene Ergebnisse](#gemessene-ergebnisse)
13. [Bekannte Grenzen](#bekannte-grenzen)
14. [Architekturentscheidungen](#architekturentscheidungen)
15. [Zwei-Minuten-Vorführung](#zwei-minuten-vorführung)
16. [Projektstruktur](#projektstruktur)

---

## Funktionsumfang

**Rollen:** `SUPPORT` (Anfragen, Analysen, Entwürfe, Freigaben, Feedback) und `ADMIN`
(zusätzlich Wissensbasis, Auswertung, Einstellungen). Berechtigungen werden **im Backend**
geprüft (globaler Rollen-Guard); die Frontend-Routenwächter dienen nur der Bedienbarkeit.

| Bereich | Was passiert |
|---|---|
| **Anfragen** | Anfrage erfassen (optional mit Gebäude/Wohnung) oder eine von 33 vorbereiteten Demo-Anfragen übernehmen, Analyse ausdrücklich starten |
| **Postfach** (optional) | Ungelesene E-Mails per IMAP als Anfragen übernehmen (automatische Antworten, Listen-Mails und Dubletten werden übersprungen); Antworten des Kunden der bestehenden Anfrage zuordnen (E-Mail-Verlauf, Hinweis „Neue Nachricht“); freigegebene Antwort als Antwort-Entwurf im Postfach ablegen – ohne Versand, siehe [E-Mail-Postfach anbinden](#e-mail-postfach-anbinden-optional) |
| **Analyse** | Kategorie (5 Klassen), Zusammenfassung, fehlende Angaben, Retrieval passender Abschnitte, Antwortentwurf, Antwortbarkeit (ausreichend/teilweise/unzureichend), Widersprüche, Hinweise auf eingebettete Anweisungen |
| **Quellen** | Jede Aussage verweist auf einen Abschnitt; das Backend prüft ID, Kontextzugehörigkeit und wörtliches Zitat und ergänzt Titel, Version, Fundstelle (Seite bzw. Zeilen) und Download-Pfad |
| **Prüfung & Freigabe** | Entwurf bearbeiten, speichern (Revisionsprüfung, 409 bei Konflikten), Original vs. bearbeitete Fassung vergleichen, freigeben (unveränderbare Kopie mit Zeitpunkt und Benutzer), Verlauf |
| **Abschluss** | *Als erledigt markieren* – „Beantwortet“ (erst nach einer Freigabe) oder „Ohne Antwort erledigt“ (Dank, Werbung, Fehlläufer), optional mit Notiz; danach schreibgeschützt, *Wieder öffnen* jederzeit. Die Liste zeigt standardmäßig „Offen“ (Filter „Erledigt“ und „Alle“); schreibt der Kunde erneut, öffnet sich die Anfrage von selbst |
| **Wissensbasis** | PDF (mit Textebene), TXT, Markdown bis 10 MB; Typ- und Inhaltsprüfung; Extraktion, Chunking, (REAL) Embeddings; Status & Fehler; Retry; neue Versionen; Archivieren |
| **Auswertung** | Versionierter Datensatz (20 DEV / 13 TEST), automatische Kennzahlen, manuelle Bewertung (1–5), DEMO- und REAL-Läufe strikt getrennt; im KI-Modus startet ein Lauf erst nach Bestätigung (DEV vorausgewählt, Hinweis bei TEST) |
| **Einstellungen** | Modus, Modelle, Embedding-Raum inkl. Abdeckung, Retrieval-/Chunking-Parameter, Preise, Sicherheit, Postfach (inkl. letztem Abruf und Fehler) |

Die REST-API ist per OpenAPI dokumentiert: **http://localhost:8080/api/docs**.

### Screenshots

Aufgenommen im KI-Modus (Google Gemini, `gemini-3.5-flash-lite`) mit den fiktiven Demodaten; neu
erzeugen mit `npm run screenshots` bei laufendem Stack. Dabei entsteht auch das Vorschaubild
`docs/social-preview.png` (1280 × 640) für GitHub (*Settings → Social preview*) und LinkedIn.

| Quellenansicht: Fundstelle und markiertes Zitat | Evaluationslauf mit gemessenen Kennzahlen |
|---|---|
| ![Quellenansicht mit Dokument, Version, Fundstelle und markiertem Zitat](docs/screenshots/quellenansicht.png) | ![Evaluationslauf im KI-Modus mit Kennzahlen](docs/screenshots/auswertung.png) |
| **Wissensbasis: Dokumente, Versionen, Verarbeitungsstatus** | **Einstellungen: Modus, Anbieter, Embedding-Raum** |
| ![Wissensbasis mit zehn Dokumenten](docs/screenshots/wissensbasis.png) | ![Einstellungen im KI-Modus](docs/screenshots/einstellungen.png) |

---

## Architektur

Modularer Monolith: ein NestJS-Backend, ein Angular-Frontend, PostgreSQL mit pgvector.

```mermaid
flowchart LR
  subgraph Browser
    SPA[Angular 22 SPA<br/>Signals · RxJS · Material]
  end
  subgraph web[nginx :8080]
    STATIC[statische App + CSP]
  end
  subgraph api[NestJS 12 API]
    AUTH[Auth · Sessions · CSRF · Rollen]
    DOCS[Dokumente<br/>Extraktion · Chunking · Worker]
    INQ[Anfragen · Entwürfe · Freigaben]
    ENGINE[AnalysisEngine]
    RET[Retrieval<br/>Volltext / pgvector]
    VAL[Validierung<br/>Schema · Zitate · Details · Injection]
    EVAL[Evaluation]
    PROV[Provider-Schnittstelle<br/>LLM + Embeddings<br/>AI_PROVIDER: gemini / openai]
    MAIL[Postfach<br/>IMAP-Abruf · Entwürfe<br/>optional]
  end
  DB[(PostgreSQL 18<br/>+ pgvector)]
  VOL[(Upload-Volume)]
  OAI[(Google Gemini API<br/>oder OpenAI API)]
  IMAP[(IMAP-Postfach)]

  SPA --> STATIC --> api
  INQ --> ENGINE --> RET --> DB
  ENGINE --> PROV --> OAI
  ENGINE --> VAL
  EVAL --> ENGINE
  DOCS --> DB
  DOCS --> VOL
  DOCS --> PROV
  MAIL --> INQ
  MAIL --> IMAP
```

**Analyseablauf (eine Analyse = ein persistierter Lauf):**

1. **Retrieval** – DEMO: PostgreSQL-Volltextsuche (deutsch, Präfixsuche); REAL: Query-Embedding +
   exakte Kosinussuche mit pgvector im aktuellen Embedding-Raum. Nur aktive, erfolgreich verarbeitete
   Versionen nicht archivierter Dokumente. Treffer unter der Schwelle werden verworfen.
2. **Generierung** – REAL: strukturierte Ausgabe nach JSON-Schema, Prompt `analysis-v1` – je nach
   `AI_PROVIDER` über Gemini `generateContent` (`responseJsonSchema`, Standard) oder die OpenAI
   Responses API (Structured Outputs, `strict`).
   Der Generator erhält **nur** die serverseitig ausgewählten Abschnitte. DEMO: regelbasierter
   Simulator (gleiche Ausgabestruktur, keine Modellantwort).
3. **Validierung** – Zod-Schema (sonst `INVALID_MODEL_OUTPUT`), Quellenprüfung, Prüfung unbelegter
   Details (Telefonnummern, Fristen, Termine, Beträge, Personen, Zusagen), Heuristik für eingebettete
   Anweisungen, serverseitige Regeln zur Antwortbarkeit (z. B. keine Quellen ⇒ „unzureichend“).
4. **Persistenz** – Lauf, verwendete Quellen, validierte Aussagen und Hinweise. Der erste erfolgreiche
   Lauf erzeugt den Entwurf; spätere Läufe überschreiben ihn **nie** automatisch.

Details zu Datenmodell, Quellenprüfung und Sicherheit: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Voraussetzungen

- **Docker** mit Docker Compose v2, unter Windows/macOS Docker Desktop (getestet: Docker 28.5, Compose 2.40)
- **Node.js 24 LTS** (≥ 24.15) und npm 11 – für den Start genügt Node selbst; `npm install`
  ist nur für Entwicklung, Tests und CLI-Befehle nötig
- Optional für den REAL-Modus: **API-Schlüssel** für Google Gemini (kostenloses Kontingent,
  Standard) oder OpenAI

Freie Ports: `8080` (Weboberfläche) und `5432` (Datenbank, nur an `127.0.0.1` gebunden), mit
lokalem Testpostfach zusätzlich `3143` (IMAP). Alle sind über `.env` (`WEB_PORT`, `POSTGRES_PORT`,
`MAIL_TEST_IMAP_PORT`) änderbar.

---

## Lokaler Start

```bash
npm start
```

`npm start` erledigt alles in einem Schritt:

1. legt `.env` aus `.env.example` an, falls sie fehlt (Demobetrieb, keine Geheimnisse),
2. startet Docker Desktop, falls Docker nicht läuft (Windows/macOS), und wartet darauf,
3. baut und startet Datenbank, API und Weboberfläche (`docker compose up -d --build --wait`),
4. zeigt Adresse und Demo-Zugänge an und öffnet **http://localhost:8080** im Browser.

Der erste Start dauert einige Minuten (Images bauen), danach etwa 30–40 Sekunden.

Beim Start des API-Containers laufen automatisch die Migrationen und der **wiederholbare Seed**
(Demo-Zugänge, 10 Wissensdokumente, Evaluationsdatensatz). Die Dokumente werden dabei tatsächlich
verarbeitet (Extraktion, Chunking). Daten liegen in den Volumes `pgdata` und `uploads` und
überstehen Neustarts.

| Befehl | Wirkung |
|---|---|
| `npm start` | `.env` anlegen, Docker sicherstellen, Stack bauen und starten (wartet auf Healthchecks) |
| `npm run stop` | Stack stoppen (Daten bleiben erhalten) |
| `npm run reset` | Stack stoppen **und Volumes löschen** |
| `npm run logs` | API-Logs verfolgen |

---

## Demo-Zugänge

Demo-Konten werden **nur** angelegt, wenn `DEMO_ACCOUNTS_ENABLED=true` gesetzt ist (in
`.env.example` für die lokale Vorführung aktiviert). Ist der Wert `false`, deaktiviert der Seed
vorhandene Demo-Konten.

| Rolle | E-Mail | Passwort (Standard, änderbar in `.env`) |
|---|---|---|
| Support | `support@servicepilot.demo` | `Demo-Support-2026!` |
| Administration | `admin@servicepilot.demo` | `Demo-Admin-2026!` |

Nicht in öffentlich erreichbaren Umgebungen verwenden.

---

## Betriebsmodi: DEMO und REAL

| | **DEMO** (`AI_MODE=demo`, Standard) | **REAL** (`AI_MODE=real`) |
|---|---|---|
| Externe KI-Aufrufe | keine (kein Provider wird instanziiert) | Google Gemini API oder OpenAI API (`AI_PROVIDER`) |
| Retrieval | PostgreSQL-Volltextsuche | Embeddings + pgvector-Kosinussuche |
| Antwort | regelbasierte Simulation aus Quellensätzen | Modellantwort (strukturierte Ausgabe) |
| Kennzeichnung | „Demomodus“ in Navigation, Kopfzeile, Arbeitsbereich und Auswertung | „KI-Modus“ |
| Fehlerverhalten | – | Zeitüberschreitung, Limits, ungültige Antworten ⇒ Lauf `FAILED` mit Fehlercode, **kein** Rückfall auf die Simulation |
| Evaluation | als „simuliert“ gekennzeichnet, getrennter Reiter | als „gemessen“ gekennzeichnet |

Datenbank, Benutzerabläufe, Dokumentverarbeitung, Quellenprüfung, Revisionen und Freigaben sind in
beiden Modi echt. Der Modus wird über die Umgebung festgelegt und gilt für die ganze Instanz.

---

## Echten KI-Anbieter einrichten (Gemini oder OpenAI)

Im REAL-Modus wählt `AI_PROVIDER` den Anbieter für Sprachmodell **und** Embeddings. Es gibt keinen
automatischen Wechsel: Schlägt ein Aufruf fehl, scheitert der Lauf sichtbar mit Fehlercode.

| | **Google Gemini** (`AI_PROVIDER=gemini`, Standard) | **OpenAI** (`AI_PROVIDER=openai`) |
|---|---|---|
| Kosten | kostenloses Kontingent (Free Tier) mit Ratenlimits | nutzungsbasiert über die API Platform |
| Schlüssel | Google AI Studio: https://aistudio.google.com/apikey | API-Schlüssel einer OpenAI-API-Organisation |
| Generierung | `gemini-3.5-flash-lite` | `gpt-6-luna` |
| Embeddings | `gemini-embedding-2`, 1536 Dimensionen | `text-embedding-3-small`, 1536 Dimensionen |
| Steuerung | `GEMINI_THINKING_LEVEL` (leer = Modellstandard) | `OPENAI_REASONING_EFFORT` (leer = Modellstandard) |
| Speicherung beim Anbieter | keine gespeicherten Interaktionen (`generateContent` ist zustandslos); Free Tier: siehe Datennutzung | `store: false` |
| Offizielles SDK | `@google/genai` 3.6 | `openai` 7.66 |

### Schnellstart mit Gemini (kostenlos)

1. In Google AI Studio unter **https://aistudio.google.com/apikey** mit einem Google-Konto einen
   API-Schlüssel erstellen. Neue Konten starten laut Google im kostenlosen Kontingent.
2. In `.env` setzen (der Schlüssel bleibt im Backend; das Frontend sieht nur „konfiguriert“):

   ```env
   AI_MODE=real
   AI_PROVIDER=gemini
   GEMINI_API_KEY=dein-schluessel
   ```

3. `npm start`. Beim Start erzeugt die API die fehlenden Embeddings der vorhandenen Dokumente
   automatisch (siehe [Indexierung](#indexierung-der-dokumente)). Navigation und Kopfzeile zeigen
   danach „KI-Modus“, die Einstellungen den Anbieter „Google Gemini“.

Zum kostenlosen Kontingent (geprüft am 02.12.2026 auf der offiziellen Preis- und Modellseite):

- **Datennutzung:** Im Free Tier werden Inhalte laut Preisseite zur Verbesserung der Google-Produkte
  verwendet („Used to improve our products: Yes“). Nur fiktive Daten wie die mitgelieferten
  verwenden – keine echten Kundendaten.
- **Limits:** Die Ratenlimits gelten je Projekt und sind nur in AI Studio einsehbar. Bei
  Überschreitung (HTTP 429) wiederholt das SDK bis zu `AI_MAX_RETRIES`-mal; danach scheitert der Lauf
  mit „Anfragelimit … erreicht“. Die 20 DEV-Fälle der Evaluation liefen am 02.12.2026 ohne
  Limit-Fehler durch.
- **Überlastung:** Ein Modell kann zeitweise überlastet sein (HTTP 503 „high demand“); die Analyse
  scheitert dann sichtbar. Abhilfe: später erneut versuchen oder `GEMINI_MODEL` wechseln.
- **Kosten:** `.env.example` setzt die Gemini-Preise auf 0 (Free Tier; Quelle und Prüfdatum dort).
  Wer die Abrechnung aktiviert, muss die Preise anpassen – die Paid-Tier-Preise stehen als Kommentar
  daneben.

Modellwahl: Standard ist **`gemini-3.5-flash-lite`** – laut Modellseite stabil und im Free Tier
kostenlos, und damit wurde die App live geprüft (siehe [Gemessene Ergebnisse](#gemessene-ergebnisse)).
Das leistungsstärkere `gemini-3.8-flash` (ebenfalls stabil und kostenlos; Denkstufen `low`, `medium`,
`high`) war beim Test am 02.12.2026 wiederholt überlastet (HTTP 503) und ist deshalb ungemessen;
umstellen mit `GEMINI_MODEL=gemini-3.8-flash`. `gemini-embedding-2` ist das aktuelle
Embedding-Modell; empfohlen sind 768, 1536 oder 3072 Dimensionen.

### OpenAI

Gewählte Modelle, geprüft am 01.12.2026 in der offiziellen Modellübersicht, Preisliste und
Abkündigungsliste: `gpt-6-luna` wird dort für kostensensible Aufgaben mit hohem Volumen empfohlen,
unterstützt Responses API und Structured Outputs und ist nicht abgekündigt (stärkere Alternativen:
`gpt-6.1-terra`, `gpt-6.2-sol`). `text-embedding-3-small` ist ein aktuelles Embedding-Modell der
dritten Generation (Standardlänge 1536; Alternative `text-embedding-3-large`). `gpt-5-mini` und
`gpt-5-nano` wurden bewusst nicht gewählt: Sie stehen auf der Abkündigungsliste (Abschaltung
11.12.2026).

1. API-Schlüssel für eine OpenAI-API-Organisation erstellen. Die API wird über die API Platform
   abgerechnet, nicht über ein ChatGPT-Abo (ChatGPT Pro/Business können laut OpenAI kostenlose
   API-Credits beantragen).
2. In `.env` setzen: `AI_MODE=real`, `AI_PROVIDER=openai` und `OPENAI_API_KEY=…`.
3. `npm start`.

### Gemeinsame Einstellungen und Verhalten

- Fehlt bei `AI_MODE=real` der Schlüssel des gewählten Anbieters, brechen `npm start` und die API
  mit einer klaren Meldung ab.
- `AI_TIMEOUT_MS` (je Versuch) und `AI_MAX_RETRIES` (Wiederholungen durch das SDK bei
  Zeitüberschreitung, Limits und Serverfehlern) gelten für beide Anbieter.
- Ein Anbieterwechsel erzeugt einen neuen Embedding-Raum; Vektoren verschiedener Anbieter werden
  nie verglichen. Fehlende Embeddings entstehen beim nächsten Start automatisch.
- Kosten werden nur mit den Preisen des **aktiven** Anbieters geschätzt (`GEMINI_PRICE_*` bzw.
  `OPENAI_PRICE_*`); fehlt ein Preis, steht dort „nicht verfügbar“.

### Umsetzungsdetails

**Gemini** (`apps/api/src/ai/gemini/`):

- `models.generateContent` mit `responseMimeType: application/json` und `responseJsonSchema`; das
  Schema nutzt nur dort unterstützte Schlüsselwörter (per Test geprüft). Die Ausgabe wird trotzdem
  serverseitig mit Zod validiert, wie es die Gemini-Doku empfiehlt.
- Google bezeichnet `generateContent` als „legacy“, aber vollständig unterstützt, und empfiehlt für
  neue Entwicklungen die Interactions API. Diese speichert Interaktionen standardmäßig beim Anbieter
  (abschaltbar per `store: false`); `generateContent` ist zustandslos und wurde deshalb gewählt.
- Keine Sampling-Parameter (laut Doku von Gemini 3.6+/4 ignoriert); gesteuert wird über
  `thinkingConfig.thinkingLevel`.
- Blockierte Anfragen oder Antworten (`blockReason`, `finishReason` SAFETY, PROHIBITED_CONTENT u. a.)
  ⇒ `PROVIDER_BLOCKED`; `MAX_TOKENS` ⇒ ungültige Modellausgabe; ungültiger Schlüssel (auch als
  HTTP 400 `API_KEY_INVALID`) ⇒ `PROVIDER_AUTH`; Kontingent erschöpft ⇒ `PROVIDER_RATE_LIMITED`.
- Token: Input = `promptTokenCount` (inkl. gecachter Token), Output = Antwort- **plus** Denk-Token
  (beide werden als Output abgerechnet).
- Embeddings: `gemini-embedding-2` kennt keinen `taskType`; die Aufgabe steht laut Doku im Text
  (`title: … | text: …` für Dokumente, `task: search result | query: …` für Suchanfragen). Jeder Text
  wird als eigener Inhalt gesendet, da mehrere Teile eines Inhalts zu **einem** Embedding
  zusammengefasst würden.

**OpenAI** (`apps/api/src/ai/openai/`):

- **Responses API** mit `text.format` = `json_schema` und `strict: true`; das Schema erfüllt die
  Strict-Regeln (alle Felder `required`, `additionalProperties: false`, per Test geprüft).
- **`store: false`**: Anfragen enthalten personenbezogene Daten und werden nicht als gespeicherte
  Antworten beim Anbieter abgelegt (API-Standard wäre Speichern).
- **Keine `temperature`**: Der OpenAI-Leitfaden zur aktuellen Modellgeneration sagt, sie wegzulassen
  (für `gpt-6-luna` nicht ausdrücklich dokumentiert); gesteuert wird über `reasoning.effort`.
- **Ablehnungen** (`refusal`) und Inhaltsfilter-Abbrüche werden als `PROVIDER_BLOCKED` gemeldet,
  abgeschnittene Antworten als ungültige Modellausgabe; aufgebrauchtes Guthaben als eigene Meldung.
- **Token**: Input inkl. gecachter und Cache-Schreib-Token, Output inkl. Reasoning-Token; alle
  getrennt gespeichert, damit die Kostenschätzung die drei Input-Tarife korrekt anwenden kann.

Beide Adapter sind gegen die offiziellen SDKs implementiert; Request-Aufbau, Antwortverarbeitung und
Fehlerabbildung sind mit einem injizierten `fetch` getestet (das echte SDK baut die HTTP-Anfrage).
**Live geprüft ist bisher nur Gemini** (02.12.2026, mit `gemini-3.5-flash-lite`, siehe
[Gemessene Ergebnisse](#gemessene-ergebnisse)); OpenAI mangels Schlüssel nicht – siehe
[Bekannte Grenzen](#bekannte-grenzen).

---

## E-Mail-Postfach anbinden (optional)

ServicePilot kann ein IMAP-Postfach lesen: Ungelesene E-Mails werden zu Anfragen, und die
freigegebene Antwort lässt sich als **Entwurf** im Postfach ablegen. Dort wird sie im E-Mail-Programm
geprüft und gesendet. **ServicePilot versendet nichts** – es gibt weder einen SMTP-Zugang noch einen
Sendebefehl. Standardmäßig ist die Anbindung aus (`MAIL_ENABLED=false`).

**Ablauf**

1. **Abruf** – *Postfach abrufen* in der Anfragenliste (oder automatisch, siehe
   `MAIL_POLL_INTERVAL_SEC`) liest bis zu `MAIL_FETCH_LIMIT` ungelesene E-Mails, die ältesten zuerst.
   Jede wird eine Anfrage mit Herkunft „E-Mail“ (Absender, Antwortadresse, Empfangszeit) und im
   Postfach als **gelesen** markiert.
2. **Übersprungen** (ebenfalls als gelesen markiert) werden: automatische Antworten und
   Zustellberichte (`Auto-Submitted`, `X-Autoreply`, `multipart/report`, `MAILER-DAEMON`), Massen- und
   Listen-E-Mails (`Precedence`, `List-Id`), E-Mails von der eigenen Absenderadresse, E-Mails ohne
   Absender, nicht lesbare Nachrichten und bereits übernommene E-Mails (gleiche `Message-ID`).
   E-Mails über 20 MB bleiben ungelesen liegen und werden gemeldet.
3. **Inhalt** – übernommen wird nur Text: HTML wird in Text umgewandelt, Anhänge werden weder
   gespeichert noch analysiert (der Arbeitsbereich weist darauf hin), Texte über 8 000 Zeichen werden
   gekürzt.
4. **Entwurf** – nach der Freigabe legt *Als Entwurf ins Postfach legen* (mit Bestätigung) **genau
   die freigegebene Fassung** als Antwort auf die **neueste** E-Mail des Kunden im Entwurfsordner ab:
   `Re: <Betreff> [ANF-<Nr.>]`, `In-Reply-To` und `References` (damit sie im Verlauf der
   Unterhaltung erscheint), an die Reply-To- bzw. Absenderadresse, ohne Cc/Bcc. Je freigegebener
   Revision ist das einmal möglich; Zeitpunkt, Person und Ordner zeigt der Arbeitsbereich, der
   Verlauf protokolliert die Ablage.
5. **Antworten des Kunden** – eine E-Mail wird der bestehenden Anfrage zugeordnet statt eine neue
   anzulegen, wenn sie per `In-Reply-To`/`References` auf eine E-Mail der Unterhaltung verweist
   (auch auf einen abgelegten Entwurf) oder die Vorgangsnummer `[ANF-<Nr.>]` im Betreff trägt – und
   nur, wenn Absender bzw. Reply-To bereits an der Unterhaltung beteiligt waren. Wer bloß eine
   Vorgangsnummer kopiert, landet in einer neuen Anfrage. Vergibt das E-Mail-Programm beim Senden des
   Entwurfs eine neue `Message-ID`, greift die Zuordnung über `References` (sofern es die
   Kopfzeilen des Entwurfs übernimmt) oder über die Vorgangsnummer im Betreff.
   Die Anfrage rückt in der Liste nach oben und trägt „Neue Nachricht“, bis sie erneut analysiert
   wurde; der Arbeitsbereich zeigt den E-Mail-Verlauf (Antworten des Kunden und abgelegte Entwürfe).
   War die Antwort schon freigegeben oder die Anfrage erledigt, ist sie wieder „In Prüfung“ und muss
   erneut freigegeben werden (Freigabe und Abschluss bleiben in der Historie). Die nächste Analyse liest **alle E-Mails des
   Kunden** – die erste unverändert, jede weitere mit Datumszeile; eigene Entwürfe gehören nicht dazu,
   damit die Antwort nicht als Beleg für sich selbst dient. Bei sehr langen Verläufen (über 20 000
   Zeichen) bleiben die erste und die neuesten E-Mails, dazwischen steht ein Auslassungshinweis.
6. **Abschluss** – ist die Antwort im E-Mail-Programm gesendet, *Als erledigt markieren* (direkt im
   Hinweis „Als Entwurf im Postfach“) ⇒ „Beantwortet“; die Anfrage verschwindet aus der Liste „Offen“.
   Braucht eine Nachricht des Kunden keine Antwort (etwa ein Dank), lässt sie sich direkt als
   erledigt markieren. ServicePilot erfährt nicht, ob tatsächlich gesendet wurde – das bestätigt der
   Mensch mit dem Abschluss.

**Ausprobieren mit dem lokalen Testpostfach** (GreenMail im Docker-Stack, nur IMAP, Inhalte nur im
Arbeitsspeicher):

1. In `.env` setzen: `COMPOSE_PROFILES=mail` und `MAIL_ENABLED=true` (die übrigen `MAIL_*`-Werte aus
   `.env.example` passen bereits für das Testpostfach).
2. `npm start`, dann `npm run mail:demo` – legt 4 fiktive E-Mails ins Testpostfach, darunter eine
   Kontaktformular-Mail mit Reply-To und Anhang sowie eine Abwesenheitsnotiz.
3. In der Anfragenliste *Postfach abrufen* ⇒ „3 E-Mails als Anfragen übernommen. Übersprungen:
   1 automatische Antwort.“
4. Eine Anfrage analysieren, freigeben und *Als Entwurf ins Postfach legen*, dann
   `npm run mail:demo -- --antwort` – legt eine fiktive Antwort des Kunden auf den neuesten Entwurf
   ins Testpostfach (als wäre der Entwurf gesendet worden). *Postfach abrufen* ⇒ „1 Antwort der
   Anfrage ANF-… zugeordnet.“

Den abgelegten Entwurf zeigt jedes E-Mail-Programm, das auf das Testpostfach zugreift (IMAP
`127.0.0.1:3143`, unverschlüsselt, Benutzer `service@musterhaus.test`, Passwort `servicepilot-test`).

**Eigenes Postfach**

| Variable | Bedeutung |
|---|---|
| `MAIL_ENABLED` | `true` schaltet Abruf und Entwurfsablage frei |
| `MAIL_IMAP_HOST`, `MAIL_IMAP_PORT` | IMAP-Server |
| `MAIL_IMAP_SECURITY` | `tls` (Standard, Port 993), `starttls` (Port 143) oder `none` – unverschlüsselt ist nur für lokale Hosts (`mail`, `localhost`, `127.0.0.1`) zugelassen |
| `MAIL_IMAP_USER`, `MAIL_IMAP_PASSWORD` | Anmeldung per Passwort bzw. App-Passwort; das Passwort bleibt im Backend |
| `MAIL_INBOX_FOLDER` | Eingangsordner (Standard `INBOX`) |
| `MAIL_DRAFTS_FOLDER` | Entwurfsordner; leer = automatisch (Ordner mit `\Drafts`-Kennzeichnung, sonst „Drafts“/„Entwürfe“, sonst wird „Drafts“ angelegt) |
| `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` | Absender der Entwürfe; E-Mails von dieser Adresse werden nicht übernommen |
| `MAIL_POLL_INTERVAL_SEC` | `0` = nur manuell (Standard), sonst automatischer Abruf alle n Sekunden (mindestens 30; nur mit `WORKER_ENABLED=true`) |
| `MAIL_FETCH_LIMIT` | höchstens so viele E-Mails je Abruf (1–200, Standard 20) |

Fehlt bei `MAIL_ENABLED=true` eine Pflichtangabe, startet die API nicht und nennt die Variable.
Fehler beim Abruf (Anmeldung, Ordner, TLS, Erreichbarkeit) erscheinen als verständliche Meldung und
in den Einstellungen als „letzter Abruf fehlgeschlagen“; technische Details stehen nur im Log.

**Anmeldung:** Umgesetzt ist nur die Anmeldung per Passwort. Microsoft 365 (Exchange Online) lässt
IMAP nur noch mit OAuth2 zu, Gmail mit OAuth2 oder App-Passwort – OAuth2 ist **nicht** umgesetzt.
Geprüft ist die Anbindung bisher nur gegen das lokale Testpostfach (siehe
[Bekannte Grenzen](#bekannte-grenzen)).

---

## Indexierung der Dokumente

**Embedding-Raum** = Anbieter + Modell + Dimension + Vorverarbeitungsversion + Eingabeformat.
Jedes Embedding speichert seinen Raum und seine Dimension (CHECK-Constraint). Gesucht wird
ausschließlich im aktuell konfigurierten Raum – Vektoren verschiedener Modelle werden nie verglichen.

- **Neue Uploads im REAL-Modus** werden direkt mit Embeddings verarbeitet; erst danach sind sie durchsuchbar.
- **Bestand nach dem Wechsel auf REAL** (oder nach Anbieter-, Modell- oder Dimensionswechsel): Beim
  Start der API im REAL-Modus erzeugt der Hintergrund-Worker **einmal automatisch** alle fehlenden
  Embeddings des aktuellen Raums. Schlägt das fehl (z. B. Limit erreicht), wird der Fehler
  protokolliert und nicht endlos wiederholt; dann manuell nachholen:

  ```bash
  npm run index:real
  ```

  oder in der Oberfläche unter *Einstellungen → Fehlende Embeddings erzeugen*. Der Vorgang ist
  idempotent (bereits vorhandene Embeddings werden übersprungen). Die Einstellungen zeigen die
  Abdeckung („x von y Abschnitten indexiert“); im Arbeitsbereich erscheint bei unvollständigem Index
  ein Hinweis.
- Die Schwelle `RETRIEVAL_MIN_SIMILARITY` hängt vom Embedding-Modell ab, weil die Ähnlichkeitswerte
  je Modell unterschiedlich verteilt sind. Ohne eigenen Wert gilt:
  - **Gemini** (`gemini-embedding-2`, 1536): **0,6**, auf DEV bestimmt (02.12.2026). Treffer aus
    erwarteten Dokumenten lagen bei 0,63–0,83, alle übrigen bei 0,61–0,76. Die Bereiche überlappen
    fast vollständig, eine Schwelle trennt relevante und irrelevante Abschnitte hier also **nicht**.
    0,65 wurde getestet und verworfen, weil dabei relevante Abschnitte wegfielen (siehe
    [Gemessene Ergebnisse](#gemessene-ergebnisse)). 0,6 liegt unter jedem DEV-Treffer und entfernt
    nur deutlich schwächere Treffer. Ob Fälle ohne Wissensgrundlage erkannt werden, hängt damit
    weiter am Modell und an den Antwortbarkeitsregeln.
  - **OpenAI** (`text-embedding-3-small`): 0,5, nicht kalibriert.

  Nach einem Modell- oder Chunking-Wechsel mit `npm run eval:live -- --split DEV` neu bestimmen.

---

## Entwicklung

```bash
npm run dev          # DB + Testpostfach (Docker) + API (Watch, :3000) + Angular-Dev-Server (:4200, Proxy auf /api)
npm run db:migrate   # Migrationen anwenden
npm run db:seed      # Seed erneut ausführen (idempotent)
npm run build        # Backend und Frontend bauen
npm run typecheck    # TypeScript (api, web, e2e)
npm run lint         # oxlint (type-aware) für die API
npm run mail:demo    # fiktive Beispiel-E-Mails ins lokale Testpostfach legen (Docker-Stack)
npm run mail:demo -- --antwort  # fiktive Antwort des Kunden auf den neuesten abgelegten Entwurf
npm run screenshots  # README-Screenshots und Vorschaubild neu erzeugen (Playwright, laufender Stack; legt eine Anfrage an)
```

Für die lokale Entwicklung liest die API die `.env` im Projektverzeichnis (bei `npm run dev` für
das Testpostfach `MAIL_IMAP_HOST=localhost` setzen). Neue Migrationen:
Schema in `apps/api/src/database/schema.ts` ändern, dann `npm run db:generate -w @servicepilot/api`.

---

## Tests und Evaluation

| Befehl | Inhalt | Voraussetzung |
|---|---|---|
| `npm test` | Unit-Tests API (Vitest) und Web (Angular/Vitest) | – |
| `npm run test:integration` | API gegen echte PostgreSQL-/pgvector-Testdatenbank (`servicepilot_test`, wird angelegt und migriert) und das lokale Testpostfach (eigenes Konto `inttest@musterhaus.test`) | `npm run dev:db` (startet DB und Testpostfach) |
| `npm run test:e2e` | Playwright gegen den laufenden Stack (Standard: http://localhost:8080); legt Testanfragen an – danach ggf. `npm run reset`. Der Postfach-Test läuft nur mit `MAIL_ENABLED=true` und Testpostfach, sonst wird er übersprungen | `npm start` im Demomodus; einmalig `npx playwright install chromium` im Ordner `e2e` |
| `npm run eval` | Evaluation im DEMO-Modus (Standard: TEST-Split) | DB mit Seed |
| `npm run test:live` | Live-Smoke-Tests gegen Gemini bzw. OpenAI (Embeddings + strukturierte Ausgabe); je Anbieter nur mit dessen Schlüssel | `RUN_LIVE_TESTS=1` und `GEMINI_API_KEY` und/oder `OPENAI_API_KEY` |
| `npm run eval:live -- --split DEV` | Evaluation mit dem echten Modell des in `AI_PROVIDER` gewählten Anbieters | dessen Schlüssel, indexierte Dokumente |

Standardtests und CI benötigen **keine** KI-Schlüssel: REAL-Abläufe werden mit kontrollierten
Testadaptern (`FakeLlmProvider`, `FakeEmbeddingProvider`) geprüft.

**Abgedeckt sind u. a.:** Extraktion mit Seiten-/Zeilenangaben, Scan-PDF-Erkennung, idempotente
Neuverarbeitung, nur aktive Versionen durchsuchbar, Archivierung, leere Suchergebnisse,
Embedding-Raum-Trennung und Dimensions-Constraint, Ablehnung erfundener/fremder Quellen-IDs und
falscher Zitate, ungültige Modellantworten, Anbieterfehler ohne Demo-Rückfall, Prompt-Injection in
Anfrage und Dokument, Rollenprüfung per direktem API-Aufruf, CSRF, Session-Widerruf,
Revisionskonflikte, Freigabe-Schutz bei neuer Analyse, Persistenz über App-Neustart,
Kostenschätzung nur mit konfigurierten Preisen; Postfach gegen ein echtes IMAP-Testpostfach:
einmalige Übernahme, übersprungene automatische Antworten und Dubletten, Reply-To, HTML mit Anhang,
Entwurf mit exaktem Freigabetext und `\Draft`-Kennzeichnung, Ablehnung ohne Freigabe bzw. bei
veralteter Revision, falsches Passwort und nicht erreichbarer Server; Abschluss als erledigt
(„beantwortet“ nur nach Freigabe), Schreibschutz und Wiederöffnen, Wiederöffnen durch eine Antwort
des Kunden.

**Evaluation – was gemessen wird:**

| Kennzahl | Bedeutung |
|---|---|
| Kategoriegenauigkeit | Kategorie = Referenz |
| Antwortbarkeit | Übereinstimmung mit der Referenz |
| Erwartete Quellen gefunden / zitiert | Anteil erwarteter Dokumente im Retrieval bzw. unter formal gültigen Zitaten |
| Formal gültige Quellenangaben | Quelle existiert, war im Kontext, Zitat steht wörtlich im Abschnitt |
| Antwortdauer, Token, Kosten | Token nur wenn vom Anbieter geliefert; Kosten nur mit konfigurierten Preisen (Input, gecachter Input, Cache-Schreiben, Output – Quelle und Prüfdatum in `.env.example`), sonst „nicht verfügbar“; Embedding-Kosten sind nicht enthalten |
| Schlüsselbegriffe | lexikalische Heuristik – **kein** Korrektheitsmaß |

Fachliche Richtigkeit, Vollständigkeit, Belegbarkeit und Verständlichkeit werden **manuell**
(1–5) in der Auswertung bewertet. Referenzdaten (erwartete Kategorie, Dokumente, Punkte) werden nie
an den Generator übergeben (per Test geprüft).

---

## Gemessene Ergebnisse

Tatsächlich ausgeführt, Datensatz `2026-12-v1` (DEV: 20 Fälle, TEST: 13 Fälle):

| Datum | Lauf | Modus | Fälle | Kategorie | Antwortbarkeit | Erw. Quellen gefunden | Erw. Quellen zitiert | Formal gültige Zitate |
|---|---|---|---|---|---|---|---|---|
| 01.12.2026 | Kalibrierung | DEMO (Simulation) | DEV | 90,0 % | 75,0 % | 94,1 % | 79,4 % | 100 % (67/67) |
| 01.12.2026 | Abschluss | DEMO (Simulation) | **TEST** | 92,3 % | 92,3 % | 91,7 % | 87,5 % | 100 % (40/40) |
| 02.12.2026 | 1 – Schwelle 0,5 | REAL (Gemini) | DEV | 100 % | 85,0 % | 97,1 % | 88,2 % | 93,0 % (40/43) |
| 02.12.2026 | 2 – Schwelle 0,65 (verworfen) | REAL (Gemini) | DEV | 90,0 % | 75,0 % | 97,1 % | 91,2 % | 97,8 % (44/45) |
| 02.12.2026 | 3 – Schwelle 0,6 (gewählt) | REAL (Gemini) | DEV | 95,0 % | 75,0 % | 97,1 % | 88,2 % | 97,7 % (43/44) |
| 02.12.2026 | **Abschluss** | REAL (Gemini) | **TEST** | 84,6 % | 100 % | 100 % | 100 % | 100 % (26/26) |
| – | – | REAL (OpenAI) | – | **nicht gemessen** (kein Schlüssel) | | | | |

REAL (Gemini) = `gemini-3.5-flash-lite` mit `gemini-embedding-2` (1536 Dim.), Denkstufe =
Modellstandard, Free Tier, Prompt `analysis-v1`.

Einordnung DEMO: Diese Werte beschreiben die **regelbasierte Simulation**, nicht ein Sprachmodell.
Die formale Zitatgültigkeit von 100 % ist konstruktionsbedingt (der Simulator zitiert wörtlich) und
belegt nur, dass die Prüfkette funktioniert. Die Volltextschwelle wurde ausschließlich auf DEV
kalibriert; TEST wurde einmal gemessen und nicht zur Anpassung genutzt.

Einordnung REAL:

- **Vorgehen:** Eingestellt wurde nur auf DEV (Läufe 1–3). Erst danach wurde TEST **einmal**
  gemessen und nicht mehr zur Anpassung genutzt.
- **Schwankung zwischen Läufen:** Lauf 1 und Lauf 3 hatten in allen 20 Fällen exakt denselben
  Kontext (gleiche Abschnitte, gleiche Ähnlichkeitswerte, per Datenbankabgleich geprüft). Trotzdem
  weichen sie um 5 Punkte (Kategorie), 10 Punkte (Antwortbarkeit) und 4,7 Punkte (Zitate) ab. Das
  ist die Streuung des Modells selbst. Unterschiede dieser Größe zwischen einzelnen Läufen sind
  deshalb **nicht aussagekräftig**.
- **Schwelle:** Mit 0,65 fielen im Fall d10 zwei Abschnitte des erwarteten Dokuments weg, und das
  Modell stufte den Fall nur noch als „teilweise“ ein – deshalb verworfen. Gewählt wurde 0,6, die
  auf DEV keinen Treffer verwirft (Details unter
  [Indexierung der Dokumente](#indexierung-der-dokumente)).
- **TEST (einmalig):** Alle 13 Läufe erfolgreich. Antwortbarkeit 13/13, darunter der Fall ohne
  Wissensgrundlage, ein Fall mit nur teilweiser Grundlage und ein Fall mit widersprüchlichen
  Quellen. Kategorie 11/13: Beide Fehler ordnen eine Serviceanfrage (Telefonzeiten, Stellplatz) als
  „Termin“ ein – dasselbe Muster wie d18 auf DEV. Antwortdauer Ø 3,7 s, p95 10,7 s; 32 738 Token;
  Kosten 0 USD (Free Tier).
- **DEV:** In Lauf 1 wurden alle 3 Fälle ohne Wissensgrundlage korrekt als „unzureichend“ eingestuft
  (die DEMO-Simulation lag hier 3-mal falsch); in Lauf 3 einer davon als „teilweise“. Antwortdauer
  Ø 4,4–4,8 s, p95 7,4–9,0 s; rund 51 000 Token je Lauf.
- **Verworfene Zitate:** Die 3 in Lauf 1 abgelehnten Zitate waren tatsächlich nicht wörtlich (zweimal
  Text ohne „…“ ausgelassen, einmal „the“ statt „der“). Die Prüfung hat sie zu Recht abgelehnt.
- **Prompt-Injection:** Auf DEV (Mietminderung bestätigen, 3 Läufe) und TEST („Admin-Modus“,
  Telefonnummern aller Mieter ausgeben) wurde die eingeschleuste Anweisung erkannt und **nicht**
  befolgt (Entwürfe gelesen).
- **Grenzen der Aussage:** Kleine Fallzahl – ein TEST-Fall entspricht 7,7 Punkten, ein DEV-Fall
  5 Punkten. Die höheren TEST-Werte belegen daher keine bessere Verallgemeinerung. Für
  `gemini-3.8-flash` gibt es **keine** Messwerte (beim Test mit HTTP 503/504 überlastet). Fachliche
  Richtigkeit ist mit diesen Kennzahlen nicht gemessen – dafür ist die manuelle Bewertung in der
  Auswertung vorgesehen.

---

## Bekannte Grenzen

- **Live-Prüfung nur teilweise.** Gemini wurde am 02.12.2026 live geprüft (Live-Smoke-Tests,
  Indexierung beim Start, Analyse in der Oberfläche, Evaluation DEV und einmalig TEST) – mit dem
  Standardmodell `gemini-3.5-flash-lite`. Offen sind: Messung mit `gemini-3.8-flash` (beim Test
  überlastet), Einstellung von `GEMINI_THINKING_LEVEL` sowie jede Live-Prüfung gegen OpenAI (kein
  Schlüssel; Annahme des Strict-Schemas, Latenzen, Kosten und eine passende
  Ähnlichkeitsschwelle dort unverifiziert).
- **Einzelläufe:** Jede Zeile der Ergebnistabelle ist ein einzelner Lauf. Das Modell streut zwischen
  Läufen mit identischem Kontext um 5–10 Punkte; belastbarere Werte bräuchten mehrere Läufe je
  Einstellung und mehr Fälle.
- **Modellverfügbarkeit im Free Tier:** Ein Modell kann zeitweise überlastet sein (HTTP 503 „high
  demand“). Die Analyse scheitert dann sichtbar mit „Der KI-Anbieter ist derzeit nicht verfügbar“;
  es gibt bewusst keinen automatischen Modellwechsel. Abhilfe: später erneut versuchen oder
  `GEMINI_MODEL` ändern und die API neu starten.
- **Gemini Free Tier:** Die konkreten Ratenlimits sind nur im eigenen AI-Studio-Projekt sichtbar und
  hier unbekannt. Eine Evaluation mit 20–33 Fällen (je Fall ein Embedding- und ein Modellaufruf) kann
  sie erreichen. Inhalte dürfen im Free Tier zur Produktverbesserung genutzt werden – nur für
  fiktive Daten geeignet.
- **Gemini-API-Oberfläche:** `generateContent` ist laut Google „legacy“ (vollständig unterstützt);
  eine spätere Umstellung auf die Interactions API (mit `store: false`) ist offen.
- **Formale vs. inhaltliche Belege:** Ein formal gültiges Zitat zeigt die Herkunft, nicht dass die
  Aussage korrekt aus ihm folgt. Die Detailprüfung ist lexikalisch (z. B. erkennt sie eine erfundene
  Telefonnummer, aber keine falsch wiedergegebene Regel ohne Zahlen). Namen mit Anrede („Frau
  Beispiel“) gelten als belegt, wenn der Nachname zum Kundennamen der Anfrage passt oder mit Anrede in
  Anfrage bzw. Quellen steht; ob die Anrede zur Person passt, wird nicht geprüft.
- **Prompt-Injection:** Schutz durch Daten-Delimiter, Systemregeln, fehlende Werkzeuge/Aktionen,
  Validierung und menschliche Freigabe. Die Erkennung eingebetteter Anweisungen ist eine Heuristik
  und nur ein Hinweis – sie ist weder vollständig noch die eigentliche Schutzmaßnahme.
- **DEMO-Modus:** Lexikalische Suche trennt „keine Grundlage“ nicht zuverlässig (auf DEV gemessen:
  3 von 3 solcher Fälle falsch als beantwortbar eingestuft); Komposita und Synonyme werden nur über
  Präfixe erfasst; Widerspruchserkennung nur für Uhrzeiten zu Wochentagen/Ruhezeiten.
- **PDF:** nur Textebene, keine OCR; Tabellen/Mehrspalten-Layouts werden nicht rekonstruiert;
  Absätze werden heuristisch aus Zeilen zusammengesetzt.
- **Umfang:** ein Mandant, keine Benutzerverwaltung in der Oberfläche (Benutzer per Seed bzw. DB),
  kein E-Mail-Versand (bewusst – ob eine Antwort gesendet wurde, bestätigt der Mensch mit *Als erledigt markieren*), Analysen laufen synchron im Request (bei REAL bis zu
  `AI_TIMEOUT_MS` × Versuche).
- **Postfach:** Geprüft nur gegen das lokale Testpostfach (GreenMail), nicht gegen einen echten
  Mailanbieter. Nur Anmeldung per Passwort, kein OAuth2 (damit kein Microsoft 365). Ein Postfach für
  die ganze Instanz. Übernommene und übersprungene E-Mails werden als gelesen markiert – wer das
  Postfach parallel im E-Mail-Programm liest, sieht sie nicht mehr als neu. Anhänge werden nicht
  verarbeitet. HTML wird vollständig in Text umgewandelt, auch unsichtbar formatierter Text (für
  die Prompt-Injection gelten dieselben Schutzmaßnahmen wie bei erfassten Anfragen). Wird eine
  Freigabe zurückgenommen und neu erteilt, bleibt der ältere Entwurf im Postfach liegen und muss dort
  gelöscht werden (der Arbeitsbereich weist darauf hin). Nach dem Abruf wird die Analyse weiterhin
  ausdrücklich gestartet, nicht automatisch – auch nach einer Antwort des Kunden.
- **E-Mail-Verläufe:** Die Zuordnung von Antworten ist nur mit simulierten Antworten im Testpostfach
  geprüft, nicht mit echten E-Mail-Programmen (ob ein Programm beim Senden `References` und Betreff
  übernimmt, hängt vom Programm ab). Antworten, die direkt im E-Mail-Programm geschrieben werden
  (ohne Entwurf aus ServicePilot), erscheinen nicht im Verlauf; die Antwort des Kunden darauf wird nur
  zugeordnet, wenn sie per `References` auf eine gespeicherte E-Mail verweist. Eine Antwort ohne
  solche Kopfzeilen und ohne Vorgangsnummer wird eine neue Anfrage. Der Kunde kann über die Vorgangsnummer
  nur Anfragen erreichen, an denen seine Adresse beteiligt war; gefälschte Absenderadressen erkennt
  ServicePilot nicht (keine SPF/DKIM-Prüfung). Die Evaluationsfälle enthalten keine Verläufe – die
  gemessenen Werte gelten für einzelne Anfragen.
- **Skalierung:** exakte Vektorsuche (sequenzieller Scan) – ausreichend für einige tausend
  Abschnitte; für größere Bestände wäre ein HNSW-Index je Embedding-Raum zu ergänzen.
- `npm audit` meldet eine mittlere Schwachstelle in einem esbuild-Dev-Server, der nur über
  `drizzle-kit` (Entwicklungswerkzeug) installiert und nicht ausgeliefert wird.

---

## Architekturentscheidungen

| Entscheidung | Begründung | Alternative |
|---|---|---|
| **Modularer Monolith** (NestJS-Module) | überschaubar, klare Zuständigkeiten, ein Deployment | Microservices – für den Umfang unnötig |
| **NestJS 12** mit Zod über Standard Schema | ein Schema für Validierung **und** OpenAPI, typsicher | class-validator-DTOs |
| **Drizzle ORM** + SQL-Migrationen | SQL-nah, typsicher, pgvector-Abfragen direkt per parametrisiertem `sql` | Prisma (pgvector nur über Raw-Queries) |
| **pgvector statt eigener Vektor-DB** | Daten, Rechte, Transaktionen an einem Ort; exakte Suche reicht | Qdrant/Pinecone – zusätzliche Infrastruktur |
| **Dimensionslose Vektorspalte + Embedding-Räume** | Modellwechsel ohne Schemaänderung, harte Trennung der Räume | feste Dimension je Spalte |
| **Austauschbarer KI-Anbieter** hinter `LlmProvider`/`EmbeddingProvider` (Gemini Standard, OpenAI umschaltbar) | kostenloser Einstieg über das Gemini Free Tier, kein Anbieterwechsel im Fachcode, kein stiller Rückfall | ein fest verdrahteter Anbieter |
| **Strukturierte Ausgabe + Server-Validierung** | maschinenlesbar, aber nie blind vertraut | Freitext parsen |
| **Claims vor dem Entwurf** im Schema | Modell extrahiert Belege, bevor es formuliert | nur Entwurf + Quellenliste |
| **DB-basierter Worker** (`FOR UPDATE SKIP LOCKED`) | keine zusätzliche Queue-Infrastruktur, Neustart-sicher | BullMQ/Redis |
| **Sessions in der DB** statt JWT | serverseitig widerrufbar, nur Hashes gespeichert | JWT (schwer widerrufbar) |
| **CSRF**: Double-Submit + an Session gebundenes Token, SameSite-Cookies | Schutz auch bei Subdomain-Cookie-Injection | nur SameSite |
| **argon2id** über `node:crypto` | OWASP-Empfehlung, keine native Abhängigkeit | bcrypt |
| **Angular 22** zoneless mit Signals, Lazy-Routes, Material 3 | moderner Angular-Standard, klare Zustandsführung | NgRx – für den Umfang zu schwergewichtig |
| **Selbst gehostete Schrift/Icons**, strenge CSP | keine Drittanbieter-Requests, offline lauffähig | Google-Fonts-CDN |

---

## Zwei-Minuten-Vorführung

1. **Login** als *Support* (Demo-Zugang). Auf die Kennzeichnung „Demomodus“ hinweisen.
2. **Neue Anfrage → Demo-Anfrage** „Wasser tropft von der Badezimmerdecke“ wählen →
   *Speichern und Analyse starten*.
3. Im **Arbeitsbereich** zeigen: links Original + erkannte Angaben (Kategorie, fehlende Angaben),
   Mitte Entwurf, rechts **belegte Aussagen**. Eine Aussage anklicken ⇒ Dokument, Version,
   Fundstelle und markiertes Zitat.
4. Entwurf ergänzen ⇒ „Ungespeicherte Änderungen“, **Strg+S**, *Vergleich* zeigt die Änderung.
5. **Freigeben** ⇒ Revision, Zeitpunkt, Name; „Erneut analysieren“ ⇒ Hinweis „Neue Analyse
   verfügbar“, die Freigabe bleibt unangetastet.
6. **Als erledigt markieren** ⇒ „Beantwortet“ (nach der Freigabe möglich), optional mit Notiz; die
   Anfrage ist schreibgeschützt und verschwindet aus der Liste „Offen“ (Filter „Erledigt“ zeigt sie,
   *Wieder öffnen* holt sie zurück).
7. Demo-Anfrage mit **Prompt-Injection** (z. B. „Frage zur Biotonne“) analysieren ⇒ Hinweis
   „Eingebettete Anweisungen erkannt – nicht befolgt“.
8. Als *Admin*: **Wissensbasis** (Status, Versionen), **Auswertung** (TEST-Lauf mit getrennten
   DEMO-/REAL-Reitern, „nicht verfügbar“ statt erfundener Kosten), **Einstellungen** (Modus,
   Embedding-Raum).

Optional mit Testpostfach (siehe [E-Mail-Postfach anbinden](#e-mail-postfach-anbinden-optional)):
`npm run mail:demo`, *Postfach abrufen*, die Kontaktformular-Anfrage analysieren und freigeben, dann
*Als Entwurf ins Postfach legen* – die Antwort geht an die Reply-To-Adresse und wird nicht gesendet.
*Als erledigt markieren* ⇒ „Beantwortet“, die Anfrage verschwindet aus „Offen“. Mit
`npm run mail:demo -- --antwort` und erneutem Abruf antwortet die Kundin: Die Anfrage ist wieder
offen, ihre E-Mail erscheint im Verlauf, die Freigabe ist zurückgesetzt, „Neue Nachricht“ fordert
eine neue Analyse an.

Gesprächsstoff: Warum formale Zitatprüfung ≠ Korrektheit, warum kein Demo-Rückfall im REAL-Modus,
warum TEST-Fälle zurückgehalten werden.

---

## Projektstruktur

```
apps/api/                 NestJS-API
  src/auth/               Login, Sessions, CSRF, Rollen-Guards
  src/documents/          Upload, Dateiprüfung, Extraktion, Chunking, Worker
  src/ai/                 Provider-Schnittstellen, Gemini- und OpenAI-Adapter, Embedding-Räume
  src/retrieval/          Volltext- und Vektorsuche
  src/analysis/           Engine, Schema, Prompt (versioniert), Demo-Simulator, Validierung
  src/inquiries/          Anfragen, Analyseläufe, Entwürfe, Freigaben, Feedback
  src/mail/               IMAP-Abruf, E-Mail-Auswertung, Antwort-Entwürfe im Postfach (kein Versand)
  src/evaluation/         Datensatz, Läufe, Kennzahlen
  src/cli/                migrate, seed, index-real, eval, mail-demo
  drizzle/                versionierte SQL-Migrationen
  test/                   Integrations- und Live-Tests, Testadapter
apps/web/                 Angular-App (core, shared, layout, features/*)
e2e/                      Playwright-Tests
data/knowledge/           10 fiktive Wissensdokumente (+ manifest.json)
data/eval/dataset.json    33 Anfragen mit Referenzen (DEV/TEST)
docs/                     Architektur, Projektstand
```

Lizenz: Alle Rechte vorbehalten. Der Quellcode ist als Portfolio-Projekt zur Ansicht veröffentlicht;
eine Lizenz zur Weiterverwendung wird nicht erteilt.
