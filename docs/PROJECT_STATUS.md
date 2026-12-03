# Projektstand ServicePilot AI

Diese Datei hält Implementierungsstand und offene Punkte fest, damit die Arbeit nach einem
Kontextwechsel fortgesetzt werden kann. Nur tatsächlich ausgeführte Prüfungen sind als erledigt
markiert. Stand: 03.12.2026.

## Entscheidungen (Kurzfassung, Details in docs/ARCHITECTURE.md, docs/SETUP.md und docs/EVALUATION.md)

| Thema | Entscheidung |
|---|---|
| Struktur | npm-Workspaces: `apps/api` (NestJS 12.6), `apps/web` (Angular 22.3), `e2e` (Playwright 1.65); ein Lockfile |
| Laufzeit | Node 24 LTS (lokal 24.22.2, Images 24.23.0), TypeScript 6.0.3 (Angular 22 verlangt `>=6.0 <6.1`) |
| Datenbank | `pgvector/pgvector:0.8.7-pg18`, Drizzle ORM 0.45 + drizzle-kit Migrationen |
| KI | umschaltbar per `AI_PROVIDER`: **`gemini`** (Standard, Free Tier; `@google/genai` 3.6.1, `generateContent` mit `responseJsonSchema`; `gemini-3.5-flash-lite`, `gemini-embedding-2` @ 1536) oder **`openai`** (`openai` 7.66.0, Responses API, Structured Outputs strict, `store: false`; `gpt-6-luna`, `text-embedding-3-small` @ 1536). Kein Rückfall zwischen Anbietern oder auf die Simulation |
| Preise | je Anbieter getrennt (`GEMINI_PRICE_*`, `OPENAI_PRICE_*`); nur der aktive Anbieter zählt |
| Tests | Vitest 5 (API + Angular), Playwright 1.65 |
| Postfach | optional per `MAIL_ENABLED`: imapflow 2.12 (IMAP), mailparser 3.15 (Parsen), nodemailer 10.6 nur `MailComposer` (Entwurf zusammensetzen, **kein Versand**); lokales Testpostfach GreenMail 2.1.15 (Compose-Profil `mail`) |

## Verlauf

- 01.12.2026: Erstumsetzung mit Gemini als echtem KI-Anbieter.
- 01.12.2026: Auf Wunsch auf **OpenAI** umgestellt. Gemini-Adapter und `@google/genai` entfernt.
  Modelle, Preise und Abkündigungen in der offiziellen OpenAI-Doku geprüft (developers.openai.com).
  Neu: getrennte Erfassung gecachter Input-Token und Cache-Schreib-Token (Migration
  `0002_prompt_cache_tokens`), weil OpenAI dafür eigene Tarife hat.
- 02.12.2026: `npm start` als Ein-Befehl-Start (`scripts/start.mjs`): legt `.env` an, startet
  Docker Desktop bei Bedarf, startet den Stack, zeigt Adresse/Zugänge. Fehler behoben: Die
  erwartete 401-Antwort der Sitzungsprüfung vor dem Login wurde als Fehler in die Browser-Konsole
  geschrieben (Unit-Test ergänzt). Geprüft: `npm start` mit gestopptem Docker Desktop (automatisch
  gestartet, Stack nach 34 s gesund), frischer Start nach `npm run reset` (30 s, 10 Dokumente
  verarbeitet), Web-Unit-Tests 8/8, Web-Typprüfung, E2E 9/9, Browserdurchlauf Login → Demo-Anfrage
  → Analyse → Entwurf mit 5 Quellen.
- 02.12.2026: **Gemini wieder eingebaut** – als Standard, weil das Free Tier einen kostenlosen
  REAL-Betrieb erlaubt; OpenAI bleibt per `AI_PROVIDER=openai` nutzbar. Gemini-Doku (Modelle,
  Preise, Free Tier, Structured Output, Embeddings, Fehlercodes) am 02.12.2026 auf
  aistudio.google.com/docs geprüft. Umgesetzt: neue Adapter `apps/api/src/ai/gemini/` (LLM,
  Embeddings mit Aufgaben-Präfixen, Fehlerabbildung inkl. `API_KEY_INVALID` und Kontingent),
  anbieterneutrale `AppConfig.ai`, Preise je Anbieter, Schlüsselpflicht je Anbieter (Env-Schema und
  `npm start`), Anbieter in Einstellungen/Kopfzeile, automatische Indexierung fehlender Embeddings
  beim API-Start im REAL-Modus (einmalig, Fehler werden protokolliert), Live-Smoke-Test für Gemini,
  Doku. Prompt `analysis-v1` und Ausgabeschema unverändert.
- 02.12.2026: **Erste Live-Prüfung mit Gemini** (Schlüssel des Benutzers, Free Tier).
  `gemini-3.8-flash` antwortete wiederholt mit HTTP 503 „This model is currently experiencing high
  demand“ (einmal 504), `gemini-3.5-flash-lite` sofort. Deshalb in der lokalen `.env`
  `GEMINI_MODEL=gemini-3.5-flash-lite` gesetzt (`.env.example` unverändert bei `gemini-3.8-flash`).
  Ergebnisse siehe „Tatsächlich ausgeführte Prüfungen“ und docs/EVALUATION.md „Gemessene Ergebnisse“.
- 02.12.2026: Auf Wunsch `gemini-3.5-flash-lite` als Standard übernommen (Env-Schema,
  `.env.example`, Live-Test, Doku); `gemini-3.8-flash` bleibt per `GEMINI_MODEL` wählbar.
- 02.12.2026: **GitHub-Veröffentlichung vorbereitet.** Geheimnis-Scan (Schlüsselwert aus `.env` und
  typische Schlüsselmuster) über alle 204 Dateien: 0 Funde. CI auf Actions v7 (Node 24) und
  `permissions: contents: read`; `.claude/` ignoriert; README-Screenshots per Playwright
  (`npm run screenshots`); Umbruchfehler der Einstellungsseite behoben; englische Kurzfassung.
  Erster Commit `36046f0` (Autor: GitHub-noreply-Adresse), privates Repo
  `MRaeder1904/servicepilot-ai`. **CI-Lauf 46865131407 auf GitHub: alle drei Jobs grün**
  (Typprüfung/Lint/Unit-Tests/Build, Integrationstests mit PostgreSQL + pgvector, Playwright-E2E
  gegen Docker Compose im Demomodus).
- 02.12.2026: **Vor der Veröffentlichung nachgeschärft.**
  - Detailprüfung: Anrede + Nachname gilt als belegt, wenn der Nachname zum Kundennamen der Anfrage
    passt („Frau Beispiel“ bei „Jana Beispiel“); erfundene Namen werden weiter gemeldet (2 Tests).
    In DEV-Lauf 1 (vor der Änderung) gab es 4 solche Fehlalarme, alle mit dem Nachnamen der
    Kundin bzw. des Kunden; in Lauf 2, 3 und TEST (danach) keinen.
  - `RETRIEVAL_MIN_SIMILARITY` ist jetzt je Anbieter voreingestellt (Gemini 0,6, OpenAI 0,5); ein
    gesetzter Wert hat Vorrang. Auf DEV bestimmt: Treffer erwarteter Dokumente 0,63–0,83, übrige
    0,61–0,76 (Lauf 1). 0,65 getestet (Lauf 2) und verworfen, weil in d10 zwei Abschnitte des
    erwarteten Dokuments wegfielen; 0,6 verwirft auf DEV nichts (Lauf 3).
  - Lauf 1 und 3 hatten in allen 20 DEV-Fällen identischen Kontext (per SQL geprüft) und wichen
    trotzdem um 5–10 Punkte ab – Streuung des Modells.
  - Danach **einmalig TEST** gemessen (13/13 erfolgreich, Werte im README). Nicht zur Anpassung
    genutzt.
  - README: „Auf einen Blick“ und Schnellstart; Vorschaubild `docs/social-preview.png`
    (1280 × 640, `npm run screenshots`).
- 02.12.2026: Commit `b323c0d` gepusht, CI-Lauf 46886898490 auf GitHub: alle drei Jobs grün.
- 02.12.2026: **Postfach-Anbindung (IMAP)** – erster Schritt Richtung produktiver Nutzung.
  - Ungelesene E-Mails werden per *Postfach abrufen* (optional im Intervall) zu Anfragen
    (Herkunft `EMAIL`, Migration `0003_mail_import`: Tabelle `inquiry_emails`, Spalte
    `inquiries.source`, `created_by` nullable). Automatische Antworten, Listen-Mails, eigene Adresse
    und Dubletten (eindeutiger `message_key`) werden übersprungen, alles Verarbeitete als gelesen
    markiert; E-Mails über 20 MB bleiben ungelesen.
  - Nach der Freigabe legt *Als Entwurf ins Postfach legen* genau den Freigabetext als Antwort
    (`Re:`, `In-Reply-To`/`References`, an Reply-To bzw. Absender) mit `\Draft` im Entwurfsordner ab
    – einmal je Revision, mit Revisionsprüfung. Kein Versandweg im Code.
  - Fehler (Anmeldung, Ordner, TLS, Erreichbarkeit) ⇒ 502 mit deutscher Meldung, Details nur im
    Log; `MAIL_IMAP_SECURITY=none` nur für lokale Hosts. Einstellungsseite zeigt Konfiguration
    (ohne Passwort), letzten Abruf und letzten Fehler.
  - Lokales Testpostfach GreenMail (Compose-Profil `mail`, nur IMAP, im Arbeitsspeicher),
    `npm run mail:demo` mit 4 fiktiven E-Mails; Integrationstests mit eigenem Konto.
  - CI: GreenMail als Service im Integrationsjob; E2E-Job setzt `MAIL_ENABLED=true` und
    `COMPOSE_PROFILES=mail`.
  - Dabei behoben: Die Mail-Angaben im Arbeitsbereich brachen in der schmalen Spalte mitten in der
    Adresse um (jetzt eine Spalte).
  - Commit `7658858` gepusht, **CI-Lauf 46903985151 auf GitHub: alle drei Jobs grün** – Unit API
    95/95 und Web 8/8, Integration 41/41 (mit GreenMail-Service), E2E 10/10 (der Postfach-Test lief
    mit und wurde nicht übersprungen).
  - Lokale `.env` des Benutzers auf das Testpostfach eingestellt (`COMPOSE_PROFILES=mail`,
    `MAIL_ENABLED=true`); Testpostfach vom Benutzer in Thunderbird eingebunden und angesehen.
- 02.12.2026: **E-Mail-Verläufe**:
  - Neue Tabelle `mail_messages` (eingegangene E-Mails `IN`, abgelegte Entwürfe `OUT`) statt
    `inquiry_emails`; `inquiries.last_follow_up_at`. Migration `0004_mail_threads` überträgt
    bestehende Daten, `0005_drop_inquiry_emails` entfernt die alte Tabelle.
  - Abruf ordnet Antworten des Kunden der bestehenden Anfrage zu: über `In-Reply-To`/`References`
    (auch auf abgelegte Entwürfe) oder die Vorgangsnummer `[ANF-n]` im Betreff, nur wenn Absender
    bzw. Reply-To schon an der Unterhaltung beteiligt war. Freigegebene Antwort ⇒ wieder „In
    Prüfung“, Audit `inquiry.follow_up_received`.
  - Entwurf antwortet auf die neueste E-Mail des Kunden, Betreff mit `[ANF-n]`, `References`-Kette
    höchstens 20 Einträge.
  - Analyse liest alle E-Mails des Kunden (Nachträge mit Datumszeile, höchstens 20 000 Zeichen),
    nicht die eigenen Entwürfe. Prompt und Version unverändert (Anmerkung im Prompt-Changelog).
  - Oberfläche: „Neue Nachricht“ in der Liste (Anfrage rückt nach oben, „Letzte Nachricht“),
    Hinweis im Arbeitsbereich bis zur nächsten Analyse, E-Mail-Verlauf unter der Anfrage
    (Entwürfe aufklappbar), Entwurfs-Hinweise auf Basis des Verlaufs.
  - `npm run mail:demo -- --antwort`: fiktive Antwort des Kunden auf den neuesten Entwurf im
    lokalen Testpostfach.
  - Dabei behoben: „Neue Nachricht“ und Statuswechsel fehlten nach dem Abruf in der Liste (sie wurde
    nur bei neuen Anfragen neu geladen) – vom erweiterten E2E-Test gefunden. Zeitpunkt der
    Folge-E-Mail kommt aus der Datenbank (Vergleich mit Analysezeitpunkten auch bei abweichender
    Uhr des API-Rechners). Gesprächstext hält das Zeichenlimit jetzt auch mit Auslassungshinweis ein.
  - Commit `7cadecb` gepusht, **CI-Lauf 46915808607 auf GitHub: alle drei Jobs grün**.
- 03.12.2026: **Status „Erledigt“** (Abschluss des Anwendungsfalls):
  - Neuer Status `DONE` mit Art des Abschlusses (`ANSWERED` nur nach einer Freigabe, `NO_ANSWER`),
    Zeitpunkt, Person und optionaler Notiz; Migration `0006_inquiry_done`.
  - `POST /inquiries/:id/close` und `…/reopen`; solange erledigt, lehnen Analyse, Entwurf und
    Postfach-Ablage mit 409 `INQUIRY_DONE` ab (Anfrage wird vor dem Entwurf gesperrt). Wieder
    geöffnet wird nach dem Stand des Entwurfs (`NEW`/`IN_REVIEW`/`APPROVED`).
  - Antwort des Kunden auf eine erledigte Anfrage öffnet sie wieder (freigegebener Entwurf ⇒ wieder
    in Bearbeitung), Audit mit `previousStatus`.
  - Oberfläche: *Als erledigt markieren* (Kopfzeile, Hinweis „Als Entwurf im Postfach“, Hinweis
    „Neue Nachricht“) mit Dialog; Hinweis „Erledigt – …“ und Schreibschutz; *Wieder öffnen*. Liste
    standardmäßig „Offen“, neue Filter „Offen“ und „Erledigt“, Art und Datum des Abschlusses in der Zeile.
  - Dabei behoben: Ein aufgeklappter „Verlauf“ blieb nach dem Neuladen der Anfrage beim Ladebalken
    stehen; er wird jetzt neu geladen (auch nach Speichern und Postfach-Ablage).
  - Commit `795d5fb` gepusht, **CI-Lauf 47071546256 auf GitHub: alle drei Jobs grün**.
- 03.12.2026: **Generalprobe im KI-Modus** (Gemini `gemini-3.5-flash-lite`, Haupt-Stack mit
  Testpostfach, Datenbank vorher mit `pg_dump` gesichert): `mail:demo` ⇒ *Postfach abrufen* ⇒
  Kontaktformular-Anfrage analysieren (ca. 10 s, Schadensmeldung, „ausreichend belegt“, 2/2 Zitate
  formal gültig, fehlende Angaben Telefonnummer/Zutritt richtig erkannt) ⇒ bearbeiten, Strg+S,
  Vergleich ⇒ freigeben ⇒ Entwurf ins Postfach ⇒ *Als erledigt markieren* (Beantwortet) ⇒
  `mail:demo -- --antwort` ⇒ Abruf öffnet die Anfrage wieder ⇒ erneute Analyse über den Verlauf ⇒
  Entwurf übernommen (beantwortet die Rückfrage mit der belegten Service-Telefonnummer) ⇒ freigeben,
  ablegen, erledigen. Admin: Einstellungen, Wissensbasis, Auswertung. API-Log ohne Fehler.
  - Behoben: Gebäude/Wohnung „nicht angegeben“ bei E-Mail-Anfragen, obwohl die Adresse in der
    E-Mail steht (leere Felder werden dort nicht mehr gezeigt); Knöpfe in Hinweisen wurden auf
    mehrere Zeilen gequetscht bzw. das Symbol stand allein in der ersten Zeile (Knopf bleibt
    einzeilig und rückt bei Platzmangel unter den Text); Verlauf: „Antwort des Kunden zugeordnet“
    statt „Neue E-Mail des Kunden im Verlauf · <Person>“, dazu Art des Abschlusses und „Anfrage
    wieder geöffnet“; Einstellungen: „Letzter Abruf“ nannte nur übernommene E-Mails, nicht
    zugeordnete Antworten.
  - Behoben (Risiko bei Vorführungen): Im KI-Modus startete ein Klick auf *Evaluation starten*
    sofort einen TEST-Lauf mit echten Modellaufrufen. Jetzt ist DEV vorausgewählt und jeder Lauf im
    KI-Modus braucht eine Bestätigung (mit Fallzahl; bei TEST Hinweis, TEST nur einmal je
    Konfiguration zu messen). Im Demomodus unverändert.
  - Beobachtet, nicht geändert (Prompt nur auf DEV weiterentwickeln): Der Entwurf dankt für „die
    Übermittlung des Fotos“, weil der Text „Ein Foto ist angehängt“ enthält – Anhänge werden nicht
    verarbeitet (der Arbeitsbereich weist darauf hin). Die Antwort auf eine Rückfrage beginnt wie
    eine Erstantwort, weil eigene Entwürfe bewusst nicht im Prompt stehen.
  - Commit `065e512` gepusht, **CI-Lauf 47074351676 auf GitHub: alle drei Jobs grün**.
  - Lokale Datenbank für Vorführungen aufgeräumt (vorher mit `pg_dump` gesichert): Testreste aus
    E2E-Läufen (4 Anfragen, 4 archivierte Dokumente) und doppelte Anfragen aus Screenshot-Läufen
    und Generalprobe (7) entfernt. Es bleiben 7 Anfragen in verschiedenen Stadien (davon 3 aus dem
    Postfach, 1 erledigt), die 10 Wissensdokumente und alle 5 Auswertungsläufe im KI-Modus.
  - Commit `b0ab4ac`, CI-Lauf 47078327698 grün.
- 03.12.2026: **Repo öffentlich geschaltet.** Vorher Geheimnis-Scan über die ganze Git-Historie
  (9 Commits, 333 Dateiversionen und alle Commit-Nachrichten: Schlüsselwert aus `.env` und typische
  Schlüsselmuster, 0 Funde; `.env` nie committet). Keine Actions-Secrets, Artefakte, Issues oder PRs.
  Ohne Anmeldung geprüft: Repo-Seite, README und alle README-Bilder erreichbar. Topics gesetzt:
  angular, nestjs, typescript, postgresql, pgvector, rag, gemini, openai, docker-compose,
  ai-assistant, portfolio-project.
  - Commit `334ca24`, CI-Lauf 47079545799 grün.
- 03.12.2026: **README gekürzt** (759 ⇒ rund 80 Zeilen: Kurzbeschreibung, Funktionen, Schnellstart,
  TEST-Ergebnis, Technik, Verweise). Die Details stehen unverändert in `docs/FEATURES.md`
  (Funktionen, Screenshots, Vorführung), `docs/SETUP.md` (Einrichtung, KI-Anbieter, Postfach,
  Entwicklung, Tests), `docs/EVALUATION.md` (Kennzahlen, alle Läufe, bekannte Grenzen) und
  `docs/ARCHITECTURE.md` (Überblick, Umsetzung der Adapter, Entscheidungen, Projektstruktur).

## Stand

- [x] Projektstruktur, Docker Compose (db, api, web) mit Healthchecks und Volumes
- [x] Migrationen, idempotenter Seed (Demo-Zugänge nur bei `DEMO_ACCOUNTS_ENABLED=true`)
- [x] Auth (argon2id, DB-Sessions, Widerruf, CSRF, Rollen serverseitig, Login-Rate-Limit)
- [x] Dokumente: Upload mit Inhaltsprüfung, Extraktion (Seiten/Zeilen), Chunking, Worker, Versionen, Archiv, Retry
- [x] KI-Schicht: Provider-Schnittstellen, Gemini- und OpenAI-Adapter (LLM + Embeddings), Embedding-Räume, Demo-Simulator
- [x] RAG + Validierung: Schema, Quellenprüfung, Detailprüfung, Injection-Hinweise, Antwortbarkeitsregeln
- [x] Anfragen, Analyseläufe, Entwürfe (Revisionen, Konflikte), Freigaben, Feedback, Audit
- [x] Evaluation (DEV/TEST, Kennzahlen, manuelle Bewertung, CLI, UI), Kosten mit Cache-Tarifen je Anbieter
- [x] Angular-Frontend: Login, Anfragen, Arbeitsbereich (3 Spalten/Tabs), Wissensbasis, Auswertung, Einstellungen
- [x] CI (`.github/workflows/ci.yml`) – auf GitHub ausgeführt, alle drei Jobs grün, inkl. Testpostfach
  (siehe Verlauf)
- [x] Postfach-Anbindung: IMAP-Abruf als Anfragen, freigegebene Antwort als Entwurf im Postfach (kein Versand)
- [x] E-Mail-Verläufe: Antworten des Kunden der Anfrage zuordnen, Hinweis „Neue Nachricht“, Analyse über den Verlauf
  (CI-Lauf 46915808607 grün)
- [x] Abschluss: Status „Erledigt“ (beantwortet/ohne Antwort), Schreibschutz, Wiederöffnen, Liste standardmäßig „Offen“
  (CI-Lauf 47071546256 grün)
- [x] Generalprobe im KI-Modus mit Korrekturen (CI-Lauf 47074351676 grün)
- [x] README, Architektur, Prompt-Changelog

## Tatsächlich ausgeführte Prüfungen

Nach dem Einbau von Gemini (02.12.2026) ausgeführt; Typprüfung, Lint, Unit- und Integrationstests,
Build, E2E und Geheimnis-Scan zuletzt auf dem Stand mit Status „Erledigt“ (03.12.2026):

| Prüfung | Ergebnis |
|---|---|
| `npm run typecheck` (api inkl. Tests, web, e2e) | bestanden |
| `npm run lint` (oxlint, type-aware) | ohne Befunde |
| `npm test` | API 101/101 (11 Dateien, darunter 18 Gemini-Adaptertests mit echtem SDK und injiziertem `fetch` und 17 Tests zum E-Mail-Parsen/Überspringen/Entwurf/Verlauf), Web 8/8 |
| `npm run test:integration` (echtes PostgreSQL 18 + pgvector 0.8.7, GreenMail 2.1.15) | 50/50 bestanden (8 Dateien, davon 10 Postfach-Tests, 4 davon zu Verläufen inkl. REAL-Modus mit Test-Sprachmodell, eine Datei mit 5 Tests zum Abschluss: ohne Antwort, „beantwortet“ erst nach Freigabe, Schreibschutz, Wiederöffnen, Eingabeprüfung) |
| `npm run build` | API und Web gebaut |
| `npm start` (`docker compose up -d --build --wait` auf bestehenden Volumes) | alle Container healthy, KI-Modus (Gemini) mit Testpostfach; Migration `0006_inquiry_done` auf der Benutzerdatenbank eingespielt (vorher mit `pg_dump` gesichert), alle 14 Anfragen erhalten |
| `npm run test:e2e` (Playwright) | 11/11 bestanden gegen einen **getrennten** Wegwerf-Stack (`docker compose -p servicepilot-e2e`, Ports 18080/15432/13143, Umgebung aus `.env.example` mit `MAIL_ENABLED=true`, Demomodus, keine Schlüssel); der Postfach-Test umfasst die Antwort des Kunden und jetzt auch den Abschluss als „beantwortet“, den die Antwort wieder öffnet; neuer Test 11: ohne Antwort erledigen, Liste „Offen“/„Erledigt“, wieder öffnen. Danach nur noch der Leertext des Filters „Erledigt“ geändert (Typprüfung, Build und Unit-Tests danach erneut bestanden). Der lokale Haupt-Stack blieb unberührt |
| Browser (getrennter Stack, 800 px) | `mail:demo` ⇒ *Postfach abrufen*: „3 E-Mails als Anfragen übernommen. Übersprungen: 1 automatische Antwort.“; Kontaktformular-Mail mit Reply-To und Anhang-Hinweis; Analyse ⇒ Freigabe ⇒ Entwurf im Ordner „Drafts“ an die Reply-To-Adresse; Einstellungen mit Postfach-Abschnitt |
| Browser, E-Mail-Verläufe (getrennter Stack) | Entwurf ablegen ⇒ `mail:demo -- --antwort` ⇒ *Postfach abrufen*: „1 Antwort der Anfrage ANF-1001 zugeordnet.“, Anfrage oben mit „In Prüfung“ und „Neue Nachricht“; Arbeitsbereich mit Hinweis, Verlauf (Entwurf aufklappbar), „Diese Fassung liegt bereits im Postfach“ nach erneuter Freigabe derselben Revision; Entwurfs-Hinweis „als Antwort auf die neueste Nachricht des Kunden“ |
| Migration 0004/0005 auf einer **Kopie** der Benutzerdatenbank (`pg_dump` ⇒ `servicepilot_migtest`) | 3 E-Mail-Anfragen als `IN`, 1 abgelegter Entwurf als `OUT` (Text = Freigabetext, Empfänger = Reply-To), `inquiry_emails` entfernt. Danach wurde die Benutzerdatenbank mit `npm start` migriert (vorher mit `pg_dump` gesichert); alle 3 E-Mail-Anfragen sind erhalten |
| Browser, Status „Erledigt“ (getrennter Stack, 1440 px und 375 px) | freigegebene Anfrage *Als erledigt markieren* ⇒ Dialog mit „Beantwortet“ vorausgewählt ⇒ Hinweis „Erledigt – Beantwortet“ mit Zeitpunkt, Person, Notiz; Entwurf schreibgeschützt, kein „Erneut bearbeiten“, oben *Wieder öffnen*; Liste „Erledigt“ mit „Beantwortet · Datum“; schmale Ansicht: Knöpfe brechen sauber um; Konsole ohne neue Fehler |
| README-Screenshots (`npm run screenshots`, Haupt-Stack im KI-Modus) | 6/6 erzeugt; Analyse der Demo-Anfrage mit Gemini erfolgreich, Arbeitsbereich mit *Als erledigt markieren* |
| Generalprobe im KI-Modus (Haupt-Stack, 1440 px, siehe Verlauf 03.12.2026) | ganzer Ablauf mit 2 echten Gemini-Analysen erfolgreich; nach den Korrekturen im Browser geprüft: E-Mail-Anfrage ohne leere Gebäude-/Wohnungsfelder, Knöpfe in Hinweisen einzeilig (1440 px und 375 px), Verlaufstexte, „Letzter Abruf“, Auswertung mit DEV-Vorauswahl und Rückfrage (TEST-Rückfrage geöffnet und **abgebrochen** – kein Lauf gestartet); danach `npm run test:e2e` 11/11 auf dem Wegwerf-Stack |
| Geheimnis-Scan (Schlüsselwerte aus `.env`, Postfach-Passwort falls gesetzt, typische Muster) | 230 Dateien, 0 Funde |
| REAL-Verdrahtung ohne Netzwerk (Dummy-Schlüssel, Worker aus, Testdatenbank) | `gemini`: Sprachmodell `gemini-3.8-flash`, Embeddings `gemini-embedding-2`/1536, `/api/system/info` meldet „Google Gemini“; `openai`: `gpt-6-luna`, `text-embedding-3-small`/1536, „OpenAI“ |
| `scripts/start.mjs` mit `AI_MODE=real` ohne `GEMINI_API_KEY` bzw. mit `AI_PROVIDER=claude` | Abbruch vor Docker mit Hinweis auf https://aistudio.google.com/apikey bzw. „unbekannt“ |
| Browser (Einstellungen im Demomodus) | Seite vollständig, Preisquelle „Gemini API Free Tier“, keine neuen Konsolenfehler |
| `npm run test:live` ohne Schlüssel | 4 Live-Tests übersprungen, nur die 2 Platzhalter „übersprungen“ bestanden – **keine Live-Aufrufe** |

Live gegen Gemini (02.12.2026, mit Schlüssel, Free Tier):

| Prüfung | Ergebnis |
|---|---|
| Indexierung beim API-Start (`AI_MODE=real`) | 39 Abschnitte mit `gemini-embedding-2` (1536) indexiert; Einstellungen: 37 von 37 durchsuchbaren Abschnitten |
| Live-Smoke-Test Gemini mit `gemini-3.8-flash` | Embeddings bestanden; strukturierte Ausgabe **fehlgeschlagen**: HTTP 503 (Modell überlastet), korrekt als `PROVIDER_UNAVAILABLE` gemeldet |
| Direkte Probeaufrufe `gemini-3.8-flash` (6× über ca. 10 Minuten) | 5× HTTP 503 „high demand“, 1× HTTP 504 nach 58 s |
| Live-Smoke-Test Gemini mit `gemini-3.5-flash-lite` | 2/2 bestanden: Embeddings; strukturierte Ausgabe vom API angenommen, Zod-valide, Zitat wörtlich im Abschnitt (1 062 Input-, 386 Output-Token) |
| Analyse in der Oberfläche (Demo-Anfrage „Wasser tropft von der Badezimmerdecke“) | erfolgreich: Schadensmeldung, „ausreichend belegt“, 4/4 Zitate formal gültig, 5 Abschnitte per pgvector; 1 Fehlalarm der Detailprüfung („Frau Beispiel“, inzwischen behoben); Navigation zeigt „Antworten werden mit Google Gemini erzeugt“ |
| `npm run eval:live -- --split DEV` (Lauf 1, Schwelle 0,5) | 20/20 Läufe erfolgreich; Kennzahlen in docs/EVALUATION.md „Gemessene Ergebnisse“; 3 verworfene Zitate manuell nachgeprüft – tatsächlich nicht wörtlich; Injection-Fall nicht befolgt |
| `eval:live` DEV, Lauf 2 (Schwelle 0,65) und Lauf 3 (0,6) | je 20/20 erfolgreich; 0,65 verworfen, 0,6 gewählt; Injection-Fall in allen drei Läufen nicht befolgt (Entwürfe gelesen) |
| `eval:live` TEST (einmalig, nach Festlegung auf DEV) | 13/13 erfolgreich; Kategorie 84,6 %, Antwortbarkeit 100 %, erwartete Quellen gefunden/zitiert 100 %, Zitate 26/26 formal gültig; Injection (t10) nicht befolgt |
| `index:real` (CLI) | **nicht ausgeführt** (Indexierung lief automatisch beim Start) |
| Live-Aufrufe gegen OpenAI | **nicht ausgeführt** (kein `OPENAI_API_KEY`) |

Vor dem Einbau ausgeführt und davon nicht berührt: DEMO-Evaluation DEV/TEST (siehe docs/EVALUATION.md
„Gemessene Ergebnisse“), Browserprüfung bei 800 px und 1600 px Breite.

## Offene Punkte

- Optional: `gemini-3.8-flash` messen, sobald es nicht mehr überlastet ist (dieselbe
  DEV-Evaluation), und mit `gemini-3.5-flash-lite` vergleichen.
- Optional: `GEMINI_THINKING_LEVEL` auf DEV vergleichen – wegen der Streuung mit mehreren Läufen je
  Einstellung. TEST ist für die aktuelle Konfiguration verbraucht; eine neue TEST-Messung erst nach
  einer abgeschlossenen Änderung (und so im README kennzeichnen).
- Kategorie: Serviceanfragen werden mehrfach als „Termin“ eingeordnet (d18 auf DEV, t02/t08 auf
  TEST) – Ansatz für `analysis-v2` (Kategoriebeschreibungen schärfen, nur auf DEV entwickeln).
- Beobachtete Modellschwächen (`gemini-3.5-flash-lite`): Zitate gekürzt ohne „…“, einmal „the“
  statt „der“. Möglicher Prompt-Ansatz für `analysis-v2` (nur auf DEV entwickeln).
- Unverifiziert: ob OpenAI das Strict-Schema annimmt (kein Schlüssel), tatsächliche
  Free-Tier-Limits (nur in AI Studio sichtbar; 20 DEV-Fälle liefen ohne 429).
- Gemini: `generateContent` ist laut Google „legacy“ (vollständig unterstützt); Umstellung auf die
  Interactions API (mit `store: false`) prüfen, falls `generateContent` abgekündigt wird.
- Free Tier: Inhalte dürfen von Google zur Produktverbesserung genutzt werden – nur fiktive Daten.
- E-Mail-Verläufe: nur mit simulierten Antworten im Testpostfach geprüft – ob echte E-Mail-Programme
  beim Senden des Entwurfs `References` und Betreff übernehmen, ist offen.
- Abschluss: ServicePilot erfährt nicht, ob die Antwort tatsächlich gesendet wurde – „Beantwortet“
  bestätigt der Mensch. Kein automatisches Erledigen und keine Wiedervorlage/Fristen.
- Postfach: nur gegen GreenMail geprüft, nicht gegen einen echten Anbieter; OAuth2 (Microsoft 365,
  Gmail ohne App-Passwort) nicht umgesetzt. Mögliche nächste Schritte: Anhänge anzeigen, Analyse direkt nach dem Abruf anstoßen
  (optional), mehrere Postfächer.
- GitHub: Vorschaubild unter *Settings → Social preview* setzen (nur in der Weboberfläche möglich);
  Lizenz bei Bedarf ändern (derzeit „Alle Rechte vorbehalten“).
- Optional: OCR für Scan-PDFs, Benutzerverwaltung in der UI, asynchrone Analysen mit Fortschritt.
