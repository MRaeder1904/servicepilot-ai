# Funktionen und Vorführung

## Funktionsumfang

**Rollen:** `SUPPORT` (Anfragen, Analysen, Entwürfe, Freigaben, Feedback) und `ADMIN`
(zusätzlich Wissensbasis, Auswertung, Einstellungen). Berechtigungen werden **im Backend**
geprüft (globaler Rollen-Guard); die Frontend-Routenwächter dienen nur der Bedienbarkeit.

| Bereich | Was passiert |
|---|---|
| **Anfragen** | Anfrage erfassen (optional mit Gebäude/Wohnung) oder eine von 33 vorbereiteten Demo-Anfragen übernehmen, Analyse ausdrücklich starten |
| **Postfach** (optional) | Ungelesene E-Mails per IMAP als Anfragen übernehmen (automatische Antworten, Listen-Mails und Dubletten werden übersprungen); Antworten des Kunden der bestehenden Anfrage zuordnen (E-Mail-Verlauf, Hinweis „Neue Nachricht“); freigegebene Antwort als Antwort-Entwurf im Postfach ablegen – ohne Versand, siehe [E-Mail-Postfach anbinden](SETUP.md#e-mail-postfach-anbinden-optional) |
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
| ![Quellenansicht mit Dokument, Version, Fundstelle und markiertem Zitat](screenshots/quellenansicht.png) | ![Evaluationslauf im KI-Modus mit Kennzahlen](screenshots/auswertung.png) |
| **Wissensbasis: Dokumente, Versionen, Verarbeitungsstatus** | **Einstellungen: Modus, Anbieter, Embedding-Raum** |
| ![Wissensbasis mit zehn Dokumenten](screenshots/wissensbasis.png) | ![Einstellungen im KI-Modus](screenshots/einstellungen.png) |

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

Optional mit Testpostfach (siehe [E-Mail-Postfach anbinden](SETUP.md#e-mail-postfach-anbinden-optional)):
`npm run mail:demo`, *Postfach abrufen*, die Kontaktformular-Anfrage analysieren und freigeben, dann
*Als Entwurf ins Postfach legen* – die Antwort geht an die Reply-To-Adresse und wird nicht gesendet.
*Als erledigt markieren* ⇒ „Beantwortet“, die Anfrage verschwindet aus „Offen“. Mit
`npm run mail:demo -- --antwort` und erneutem Abruf antwortet die Kundin: Die Anfrage ist wieder
offen, ihre E-Mail erscheint im Verlauf, die Freigabe ist zurückgesetzt, „Neue Nachricht“ fordert
eine neue Analyse an.

Gesprächsstoff: Warum formale Zitatprüfung ≠ Korrektheit, warum kein Demo-Rückfall im REAL-Modus,
warum TEST-Fälle zurückgehalten werden.
