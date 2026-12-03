# Architektur im Detail

## Überblick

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

## Datenmodell

```mermaid
erDiagram
  users ||--o{ sessions : "hat"
  users ||--o{ inquiries : "erfasst"
  inquiries ||--o{ mail_messages : "E-Mail-Verlauf"
  documents ||--o{ document_versions : "Versionen"
  documents |o--o| document_versions : "active_version_id"
  document_versions ||--o{ chunks : "Abschnitte"
  chunks ||--o{ chunk_embeddings : "je Embedding-Raum"
  embedding_spaces ||--o{ chunk_embeddings : ""
  inquiries ||--o{ analysis_runs : "Analyseläufe"
  analysis_runs ||--o{ analysis_sources : "übergebene Abschnitte"
  chunks ||--o{ analysis_sources : ""
  inquiries ||--o| reply_drafts : "Entwurf"
  reply_drafts ||--o{ draft_revisions : "Revisionen"
  reply_drafts ||--o{ approvals : "Freigaben (Textkopie)"
  analysis_runs ||--o{ feedback : "je Benutzer"
  eval_runs ||--o{ eval_results : ""
  eval_cases ||--o{ eval_results : ""
  users ||--o{ audit_events : "Akteur"
```

| Tabelle | Zweck / Besonderheiten |
|---|---|
| `users`, `sessions` | Rollen `SUPPORT`/`ADMIN`; Session- und CSRF-Token nur als SHA-256-Hash gespeichert; `revoked_at` für Widerruf |
| `documents` | Schlüssel (`key`), Kategorie, Status `ACTIVE`/`ARCHIVED`, `active_version_id` = einzige durchsuchbare Version |
| `document_versions` | Datei, SHA-256, Status `PENDING → PROCESSING → READY/FAILED`, Fehlercode/-text, Versuche, Seiten, Vorverarbeitungsversion |
| `chunks` | Text, Überschriftenpfad, Seiten- bzw. Zeilenbereich, generierte `tsvector`-Spalte (german) mit GIN-Index |
| `embedding_spaces` | eindeutig je Anbieter + Modell + Dimension + Vorverarbeitung + Eingabeformat |
| `chunk_embeddings` | dimensionsloser `vector` + `dimension` mit `CHECK (vector_dims(embedding) = dimension)`; PK (chunk, space) ⇒ idempotente Indexierung |
| `inquiries` | Betreff, Text, Kundenname, Gebäude/Wohnung, Status (siehe [Status einer Anfrage](#status-einer-anfrage)); `source` = `MANUAL` oder `EMAIL`; `created_by` ist bei E-Mail-Anfragen leer; bei `DONE` Abschlusszeitpunkt, Person, Art (`ANSWERED`/`NO_ANSWER`) und Notiz |
| `mail_messages` | nur bei `source = EMAIL`: alle E-Mails der Unterhaltung, älteste zuerst – `direction` `IN` (vom Kunden übernommen) oder `OUT` (als Entwurf abgelegte Antwort); `message_key` (Message-ID, sonst SHA-256 der Rohdaten; UNIQUE ⇒ keine Doppelübernahme), `message_id`/`references` für die Zuordnung, Absender, Reply-To, Empfänger, Betreff, Text, Empfangszeit, Ordner, Anhangzahl, gekürzt-Kennzeichen; bei `OUT` die freigegebene Revision und die Person. `inquiries.last_follow_up_at` hält den Eingang der letzten Antwort des Kunden (Datenbankzeit) |
| `analysis_runs` | Modus, Anbieter, Modell, Promptversion, Retrieval-Details, validiertes Ergebnis, Hinweise, Token (Input, davon gecacht/Cache-Schreiben, Output, davon Reasoning), Dauer, Rohausgabe (nur Admin-API) |
| `analysis_sources` | genau die Abschnitte, die der Generator erhalten hat, mit Rang, Score, `cited` |
| `reply_drafts` | Original (Analyse) und aktuelle Fassung, `revision` für optimistisches Locking, Freigabestatus |
| `draft_revisions` | jede Inhaltsänderung (erzeugt, bearbeitet, aus neuer Analyse übernommen) |
| `approvals` | unveränderbare Kopie des freigegebenen Textes mit Revision, Zeitpunkt, Benutzer |
| `eval_cases`, `eval_runs`, `eval_results` | Datensatz (gespiegelt aus `data/eval/dataset.json`), Läufe mit Konfiguration/Kennzahlen, Einzelergebnisse inkl. manueller Bewertung |
| `audit_events` | Änderungsereignisse (Login, Upload, Verarbeitung, Analyse, Speichern, Freigabe …) |

## Status einer Anfrage

| Status | Bedeutung | Übergang |
|---|---|---|
| `NEW` | erfasst bzw. aus dem Postfach übernommen, noch kein Entwurf | erste erfolgreiche Analyse ⇒ `IN_REVIEW` |
| `IN_REVIEW` | Entwurf in Bearbeitung | Freigabe ⇒ `APPROVED` |
| `APPROVED` | Antwort freigegeben (nichts versendet) | *Erneut bearbeiten*, Übernahme einer neuen Analyse oder Antwort des Kunden ⇒ `IN_REVIEW` |
| `DONE` | von einem Menschen als erledigt markiert: `ANSWERED` (nur mit mindestens einer Freigabe) oder `NO_ANSWER` (Dank, Werbung, Fehlläufer …) | *Wieder öffnen* oder Antwort des Kunden ⇒ Status nach Stand des Entwurfs |

`POST /inquiries/:id/close` und `…/reopen` sperren die Anfragezeile (`FOR UPDATE`) und schreiben die
Audit-Ereignisse `inquiry.closed` (Art, vorheriger Status, Notiz) bzw. `inquiry.reopened`.
Wiedergeöffnet wird nach dem Entwurf: keiner ⇒ `NEW`, in Bearbeitung ⇒ `IN_REVIEW`, freigegeben ⇒
`APPROVED`; die Abschlussfelder werden geleert (die Historie behält sie). Solange eine Anfrage
`DONE` ist, lehnen Analyse, Entwurf (speichern, freigeben, erneut bearbeiten, Analyse übernehmen) und
Entwurfsablage im Postfach mit 409 `INQUIRY_DONE` ab. Alle diese Schreibvorgänge sperren zuerst die
Anfrage (`lockOpenInquiry`) und erst danach den Entwurf – dieselbe Reihenfolge wie beim Abschließen,
damit sich Abschluss und Bearbeitung nicht überholen und keine Verklemmung entsteht. Eine Antwort des
Kunden auf eine erledigte Anfrage öffnet sie wieder (siehe [Postfach](#postfach-imap-optional)),
„Neue Nachricht“ entfällt bei `DONE`. Die Liste filtert mit `status=OPEN` auf alles außer `DONE`
(Standard der Oberfläche). Die Migration `0006_inquiry_done` ergänzt den Enum-Wert, das Enum für die
Art des Abschlusses und die Spalten.

## Dokumentverarbeitung

1. **Upload**: Endung (PDF/TXT/MD) **und** Inhalt (PDF-Header, Binärsignaturen, NUL-Bytes, gültiges UTF-8);
   der vom Client gemeldete MIME-Typ wird ignoriert. Max. 10 MB (Multer-Limit ⇒ 413).
2. **Speicherung** im Volume (`<UPLOAD_DIR>/<documentId>/<versionId>.<ext>`, atomar per Rename).
3. **Worker** (im Prozess) holt `PENDING`-Versionen per `FOR UPDATE SKIP LOCKED`; hängengebliebene
   `PROCESSING`-Versionen werden beim Start erneut eingeplant.
4. **Extraktion**: PDF seitenweise (unpdf/pdf.js), Absätze per Zeilenlängen-Heuristik rekonstruiert,
   Seitenzahl-Fußzeilen entfernt; zu wenig Text ⇒ `PDF_NO_TEXT_LAYER`. TXT/MD: UTF-8, BOM entfernt.
5. **Normalisierung** (NFC, Zeilenenden, Steuerzeichen) und **Chunking** (`text-v1`): Markdown-Überschriften
   und PDF-Seiten beginnen neue Abschnitte; Absätze bleiben möglichst ganz; lange Absätze satzweise
   (abkürzungsbewusst); Überlappung nur aus ganzen Sätzen innerhalb eines Abschnitts.
6. **REAL**: Embeddings (vor der Transaktion, Netzwerkaufruf).
7. **Eine Transaktion**: alte Chunks der Version löschen, neue Chunks und Embeddings einfügen, Version
   `READY`, Dokument auf diese Version aktivieren (nur wenn sie neuer ist als die aktive). Fehler ⇒
   `FAILED` ohne Teilergebnisse; „Erneut verarbeiten“ ist dadurch idempotent.

## Postfach (IMAP, optional)

Modul `apps/api/src/mail/`. Nur aktiv mit `MAIL_ENABLED=true`, sonst antworten die Endpunkte mit
409 `MAIL_DISABLED`. Es gibt **keinen** Versandweg: weder SMTP noch eine Sendefunktion; Nodemailer
wird nur zum Zusammensetzen der Entwurfsnachricht verwendet (`MailComposer`).

| Baustein | Aufgabe |
|---|---|
| `MailboxClient` / `ImapMailbox` | Schnittstelle zum Postfach (imapflow): ungelesene Nachrichten lesen, als gelesen markieren, Entwurf per `APPEND` mit `\Draft` ablegen, Entwurfsordner finden bzw. anlegen. Eine Verbindung je Vorgang, Zeitlimits, TLS-Zertifikatsprüfung bleibt an. Fehler ⇒ 502 `MAIL_AUTH_FAILED`, `MAIL_FOLDER_NOT_FOUND`, `MAIL_TLS_FAILED`, `MAIL_UNAVAILABLE` (Details nur im Log) |
| `mail-message.ts` | reine Funktionen: Parsen (mailparser, HTML ⇒ Text), Überspringen (automatische Antworten, Listen, eigene Adresse), Normalisieren/Kürzen, Antwort-Betreff mit Vorgangsnummer `[ANF-n]`, referenzierte Message-IDs, `References`-Kette (höchstens 20), Gesprächstext für die Analyse, Entwurf mit `In-Reply-To`/`References` |
| `MailImportService` | Abruf: höchstens ein Lauf gleichzeitig (weitere Aufrufe warten auf denselben Lauf); je Nachricht eine Transaktion – neue Anfrage (Anfrage + `mail_messages` + Audit) oder Antwort in einer bestehenden Unterhaltung (siehe unten); danach alle verarbeiteten Nachrichten als gelesen markieren; letzter Abruf/Fehler im Speicher für die Einstellungsseite |
| `MailDraftsService` | Entwurf ablegen: Anfrage gesperrt (`FOR UPDATE`), Prüfungen (E-Mail-Anfrage, freigegeben, erwartete Revision, diese Revision noch nicht abgelegt), Text aus `approvals`, Antwort auf die neueste E-Mail des Kunden, `APPEND`, `OUT`-Zeile + Audit |
| `MailPoller` | optionaler Abruf im Intervall (`MAIL_POLL_INTERVAL_SEC`, nur mit `WORKER_ENABLED`); wartet beim Herunterfahren auf einen laufenden Abruf |

**Wiederholbarkeit:** Wird eine Nachricht übernommen, aber das Markieren als gelesen scheitert
(Verbindungsabbruch), findet der nächste Abruf sie erneut und überspringt sie über den eindeutigen
`message_key` als Dublette. Umgekehrt gilt beim Entwurf: IMAP kennt keine Transaktion. Scheitert nach
erfolgreichem `APPEND` das Speichern in der Datenbank, liegt der Entwurf im Postfach, ohne vermerkt
zu sein; ein erneuter Versuch legt ihn dann ein zweites Mal ab. Die Zeilensperre verhindert nur
gleichzeitige Doppelablagen.

**E-Mail-Verläufe:** Beim Abruf sucht `findConversation` zuerst über `In-Reply-To` und
`References` (neueste zuerst, höchstens 50) eine gespeicherte E-Mail mit dieser `message_id` –
eingegangene E-Mails wie abgelegte Entwürfe –, danach über die Vorgangsnummer `[ANF-n]` im Betreff
(nur Anfragen aus dem Postfach). Ein Treffer zählt nur, wenn Absender oder Reply-To der neuen E-Mail
in dieser Unterhaltung schon als Absender, Reply-To oder Empfänger vorkommt (Vergleich ohne
Groß-/Kleinschreibung); sonst entsteht eine neue Anfrage. Die Antwort wird in einer Transaktion mit
gesperrter Anfrage gespeichert: `IN`-Zeile, `last_follow_up_at = now()`, bei Status `APPROVED`
oder `DONE` zurück auf `IN_REVIEW` (ohne Entwurf `NEW`), ein freigegebener Entwurf wieder auf `DRAFT`
(der Freigabeeintrag bleibt unverändert), Abschlussfelder geleert, Audit
`inquiry.follow_up_received` mit `reopened` und `previousStatus`. „Neue Nachricht“ (Liste und Arbeitsbereich) gilt,
solange `last_follow_up_at` jünger ist als die letzte Analyse; beide Zeitpunkte stammen aus der
Datenbank, damit eine abweichende Uhr des API-Rechners nichts verfälscht. Die Analyse erhält bei
Anfragen mit Antworten den Gesprächstext aller `IN`-E-Mails (älteste zuerst, ab der zweiten mit
Zeile `--- Weitere Nachricht vom <Datum> Uhr ---`, höchstens 20 000 Zeichen: erste und neueste
E-Mails, dazwischen ein Auslassungshinweis) im selben `<anfrage>`-Block; `OUT`-Entwürfe nicht,
sonst würde die Detailprüfung Angaben aus der eigenen Antwort als vom Kunden genannt werten. Die
Migration `0004_mail_threads` überträgt bestehende Daten (eingegangene E-Mail als `IN`,
abgelegter Entwurf mit dem Text der Freigabe als `OUT`), `0005_drop_inquiry_emails` entfernt die
alte Tabelle.

**Inhalte aus E-Mails** sind Daten wie jede erfasste Anfrage: gleiche Prompt-Injection-Maßnahmen,
keine automatische Analyse, keine Verarbeitung von Anhängen. Unverschlüsselte Verbindungen
(`MAIL_IMAP_SECURITY=none`) lehnt das Env-Schema für andere Hosts als das lokale Testpostfach ab.

**Tests:** Unit-Tests für die reinen Funktionen; Integrationstests gegen ein echtes IMAP-Testpostfach
(GreenMail, eigenes Konto, wird vor jedem Test geleert), darunter Zuordnung per Kopfzeilen und per
Vorgangsnummer (nur Beteiligte), Wiederöffnen der Freigabe und einer erledigten Anfrage, Entwurf als Antwort auf die neueste
E-Mail und – im REAL-Modus mit Test-Sprachmodell – der Gesprächstext im Prompt ohne eigene Antwort;
ein Playwright-Test vom Eingang über den Entwurf im Postfach und den Abschluss als „beantwortet“ bis zur
zugeordneten Antwort des Kunden, die die Anfrage wieder öffnet.

## KI-Anbieter

Fachcode (Analyse, Retrieval, Indexierung, Evaluation) kennt nur die Schnittstellen `LlmProvider`
(`generateJson`: Systemanweisung, Prompt, JSON-Schema ⇒ Text, Token, Abschlussgrund) und
`EmbeddingProvider` (`embedDocuments`, `embedQuery`, Modell, Dimension, Eingabeformat).
`AiModule` erzeugt die Implementierungen beim Start:

| `AI_MODE` / `AI_PROVIDER` | LLM | Embeddings |
|---|---|---|
| `demo` | keiner (`null`) – Simulator, Volltextsuche | keiner (`null`) |
| `real` / `gemini` (Standard) | `GeminiLlmProvider` (`@google/genai`, `models.generateContent`) | `GeminiEmbeddingProvider` (`models.embedContent`) |
| `real` / `openai` | `OpenAiLlmProvider` (`openai`, Responses API) | `OpenAiEmbeddingProvider` |

- **Kein Rückfall:** Fehler eines Anbieters werden auf einheitliche Codes abgebildet
  (`PROVIDER_AUTH`, `PROVIDER_RATE_LIMITED`, `PROVIDER_TIMEOUT`, `PROVIDER_BLOCKED`, …); der Lauf
  endet als `FAILED`. Es wird weder auf die Simulation noch auf den anderen Anbieter gewechselt.
- **Konfiguration:** Das Env-Schema verlangt bei `AI_MODE=real` den Schlüssel des gewählten
  Anbieters; `AppConfig.ai` liefert eine anbieterneutrale Sicht (Bezeichnung, Modelle, Denk- bzw.
  Reasoning-Einstellung, Speicherverhalten) für Einstellungsseite, Logs und Evaluation – ohne
  Schlüssel.
- **Token:** Beide Adapter normalisieren auf `inputTokens` (inkl. gecachter), `cachedInputTokens`,
  `cacheWriteTokens` (nur OpenAI), `outputTokens` (inkl. Reasoning-/Denk-Token), `thinkingTokens`.
- **Preise:** `AppConfig.pricing` liefert nur die Preise des aktiven Anbieters
  (`GEMINI_PRICE_*` bzw. `OPENAI_PRICE_*`), damit nie Tarife des falschen Anbieters in eine
  Kostenschätzung eingehen.
- **Embedding-Räume:** Anbieter, Modell, Dimension und Eingabeformat (Gemini:
  `gemini-embed-2-prefix-v1` bzw. `gemini-tasktype-v1`) bilden den Raum. Nach einem Wechsel erzeugt
  der Worker beim Start einmal alle fehlenden Embeddings des neuen Raums.
- **Ausgabeschema:** Ein JSON-Schema für beide Anbieter; es erfüllt die Strict-Regeln von OpenAI und
  verwendet nur Schlüsselwörter, die Gemini für `responseJsonSchema` unterstützt (beides per Test
  geprüft). Die Ausgabe wird immer zusätzlich mit Zod validiert.

### Umsetzungsdetails der Adapter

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
[Gemessene Ergebnisse](EVALUATION.md#gemessene-ergebnisse)); OpenAI mangels Schlüssel nicht – siehe
[Bekannte Grenzen](EVALUATION.md#bekannte-grenzen).

## Quellenprüfung

Die Modellausgabe enthält `claims` (Aussage, `sourceId`, wörtliches Zitat), `usedSourceIds` und
`conflicts`. Das Backend prüft jede Angabe:

| Status | Bedeutung |
|---|---|
| `FORMALLY_VALID` | Quelle war Teil des übergebenen Kontexts **und** das Zitat steht (typografie-/leerzeichentolerant, Auslassungen mit „…“ erlaubt) im Abschnitt |
| `UNKNOWN_SOURCE` | ID existiert nicht |
| `NOT_IN_CONTEXT` | Abschnitt existiert, wurde dem Modell aber nicht übergeben (z. B. ID aus einem manipulierten Dokument) |
| `QUOTE_NOT_FOUND` / `QUOTE_TOO_SHORT` | Zitat nicht im Abschnitt bzw. < 12 Zeichen |

Nur `FORMALLY_VALID`-Aussagen werden als belegte Quellen angezeigt; Titel, Version, Fundstelle und
Download-Pfad ergänzt ausschließlich das Backend. Ungültige Angaben erscheinen getrennt als
„verworfene Quellenangaben“. Zusätzlich prüft der **Detail-Check**, ob Telefonnummern, E-Mail- und
Webadressen, Daten, Uhrzeiten, Fristen, Beträge, Prozentangaben und Personennamen im Entwurf auch in
Anfrage oder Kontext vorkommen; mögliche Zusagen („garantieren“, „Kosten übernehmen“ …) werden markiert.

Serverseitige Regeln: keine Quellen ⇒ Antwortbarkeit „unzureichend“; „ausreichend“ ohne einen formal
belegten Claim ⇒ „teilweise“ (jeweils mit Hinweis).

## Prompt-Injection

- Anfrage und Quellen stehen in `<anfrage>`/`<quellen>`-Blöcken; `<`/`>` in den Daten werden
  neutralisiert, damit die Blöcke nicht geschlossen werden können.
- Die Systemanweisung erklärt diese Inhalte ausdrücklich zu Daten; das Modell hat keine Werkzeuge.
- Ausgaben werden validiert (Schema, Quellen, Details); ein Mensch gibt frei; nichts wird versendet.
- Heuristische Erkennung typischer Muster (DE/EN) in Anfrage **und** Dokumenttexten ⇒ Hinweis im UI.
- Tests: Injection in der Anfrage (DEMO), in einem hochgeladenen Dokument (REAL mit Testadapter),
  Modellantwort mit erfundener Telefonnummer/Person/Frist und fremder Quellen-ID.

## Sicherheit

| Thema | Umsetzung |
|---|---|
| Passwörter | argon2id (m = 19 MiB, t = 2, p = 1), PHC-Format, konstante Laufzeit auch bei unbekannter E-Mail |
| Sessions | 256-Bit-Zufallstoken, HttpOnly + SameSite=Lax, serverseitig gespeichert (Hash), Ablauf und Widerruf |
| CSRF | `sp_csrf`-Cookie (SameSite=Strict) + Header `X-CSRF-Token`; bei Sitzungen zusätzlich Abgleich mit dem an die Session gebundenen Hash |
| Rollen | globaler `RolesGuard`, Controller/Endpunkte mit `@Roles(...)`; E2E prüft direkte API-Aufrufe |
| Rate-Limit | Login: 30 Versuche/Minute je IP |
| Header | Helmet (API), nginx: CSP ohne Inline-Skripte/Drittanbieter, `X-Frame-Options: DENY`, `nosniff` |
| Geheimnisse | API-Schlüssel und Postfach-Passwort nur im Backend (die Einstellungen zeigen nur „gesetzt“); `.env` ist git-ignoriert; `.env.example` ohne echte Werte (das Passwort dort gehört zum lokalen Testpostfach) |
| Container | API als Benutzer `node`, nginx unprivilegiert; Ports nur an `127.0.0.1` |

## REST-API (Überblick)

Alle Pfade unter `/api`, vollständig in OpenAPI (`/api/docs`, `/api/openapi.json`).

| Methode & Pfad | Rolle | Zweck |
|---|---|---|
| `GET /health`, `GET /system/info` | öffentlich | Healthcheck, Modus |
| `GET /auth/csrf`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | – | Authentifizierung |
| `GET/POST /inquiries`, `GET /inquiries/samples`, `GET /inquiries/:id`, `GET /inquiries/:id/history` | SUPPORT, ADMIN | Anfragen (paginiert, filterbar) |
| `POST /inquiries/:id/analyses`, `GET /inquiries/:id/analyses`, `GET /analyses/:id`, `PUT /analyses/:id/feedback` | SUPPORT, ADMIN | Analysen, Feedback |
| `POST /inquiries/:id/close`, `POST /inquiries/:id/reopen` | SUPPORT, ADMIN | Als erledigt markieren (`ANSWERED`/`NO_ANSWER`, Notiz) bzw. wieder öffnen (409 `INQUIRY_DONE` / `NOT_ANSWERED` / `INQUIRY_NOT_DONE`) |
| `PUT /inquiries/:id/draft`, `POST …/draft/approve`, `…/draft/reopen`, `…/adopt`, `GET …/draft/revisions` | SUPPORT, ADMIN | Entwurf (409 `REVISION_CONFLICT` / `DRAFT_APPROVED` / `INQUIRY_DONE`) |
| `GET /chunks/:id`, `GET /documents/:id/versions/:vid/file` | SUPPORT, ADMIN | Quellenansicht, Originaldatei |
| `POST /mail/fetch`, `GET /mail/status`, `POST /inquiries/:id/mail-draft` | SUPPORT, ADMIN | Postfach abrufen, Status, freigegebene Antwort als Entwurf ablegen (409 `MAIL_DISABLED` / `NOT_FROM_EMAIL` / `DRAFT_NOT_APPROVED` / `REVISION_CONFLICT` / `MAIL_DRAFT_EXISTS` / `INQUIRY_DONE`) |
| `GET/POST /documents`, `GET/PATCH /documents/:id`, `POST …/archive`, `…/activate`, `…/versions`, `…/versions/:vid/reprocess` | ADMIN | Wissensbasis |
| `GET /analyses/:id/raw` | ADMIN | Rohausgabe des Modells |
| `GET /evaluation/dataset`, `GET/POST /evaluation/runs`, `GET /evaluation/runs/:id`, `PUT /evaluation/results/:id/rating` | ADMIN | Evaluation |
| `GET /system/config`, `POST /system/reindex` | ADMIN | Konfiguration, Indexierung |

Fehlerformat: `{ statusCode, code, message, details? }` mit deutschen Meldungen (400 Validierung,
401, 403, 404, 409 Konflikte, 413 Datei zu groß, 422 Dateiinhalt, 429 Rate-Limit, 502 Postfach
nicht erreichbar bzw. Anmeldung abgelehnt).
Analyseläufe sind eigene Ressourcen: `POST …/analyses` liefert 201 mit `status: SUCCEEDED | FAILED`
und – bei Anbieterfehlern – `errorCode`/`errorMessage`.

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
