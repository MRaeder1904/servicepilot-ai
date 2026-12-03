# Evaluation, Ergebnisse und Grenzen

## Was gemessen wird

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
  [Indexierung der Dokumente](SETUP.md#indexierung-der-dokumente)).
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
