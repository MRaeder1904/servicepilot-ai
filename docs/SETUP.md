# Einrichtung und Betrieb

## Voraussetzungen

- **Docker** mit Docker Compose v2, unter Windows/macOS Docker Desktop (getestet: Docker 28.5, Compose 2.40)
- **Node.js 24 LTS** (≥ 24.15) und npm 11 – für den Start genügt Node selbst; `npm install`
  ist nur für Entwicklung, Tests und CLI-Befehle nötig
- Optional für den REAL-Modus: **API-Schlüssel** für Google Gemini (kostenloses Kontingent,
  Standard) oder OpenAI

Freie Ports: `8080` (Weboberfläche) und `5432` (Datenbank, nur an `127.0.0.1` gebunden), mit
lokalem Testpostfach zusätzlich `3143` (IMAP). Alle sind über `.env` (`WEB_PORT`, `POSTGRES_PORT`,
`MAIL_TEST_IMAP_PORT`) änderbar.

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

## Demo-Zugänge

Demo-Konten werden **nur** angelegt, wenn `DEMO_ACCOUNTS_ENABLED=true` gesetzt ist (in
`.env.example` für die lokale Vorführung aktiviert). Ist der Wert `false`, deaktiviert der Seed
vorhandene Demo-Konten.

| Rolle | E-Mail | Passwort (Standard, änderbar in `.env`) |
|---|---|---|
| Support | `support@servicepilot.demo` | `Demo-Support-2026!` |
| Administration | `admin@servicepilot.demo` | `Demo-Admin-2026!` |

Nicht in öffentlich erreichbaren Umgebungen verwenden.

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
kostenlos, und damit wurde die App live geprüft (siehe [Gemessene Ergebnisse](EVALUATION.md#gemessene-ergebnisse)).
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

Wie die beiden Adapter umgesetzt sind (Schema, Fehlerabbildung, Token): [ARCHITECTURE.md](ARCHITECTURE.md#umsetzungsdetails-der-adapter).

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
[Bekannte Grenzen](EVALUATION.md#bekannte-grenzen)).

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
    [Gemessene Ergebnisse](EVALUATION.md#gemessene-ergebnisse)). 0,6 liegt unter jedem DEV-Treffer und entfernt
    nur deutlich schwächere Treffer. Ob Fälle ohne Wissensgrundlage erkannt werden, hängt damit
    weiter am Modell und an den Antwortbarkeitsregeln.
  - **OpenAI** (`text-embedding-3-small`): 0,5, nicht kalibriert.

  Nach einem Modell- oder Chunking-Wechsel mit `npm run eval:live -- --split DEV` neu bestimmen.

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

Was die Evaluation misst und welche Werte gemessen wurden: [EVALUATION.md](EVALUATION.md).
