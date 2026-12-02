# Prompt-Versionen

Jede inhaltliche Änderung an Systemanweisung, Prompt-Aufbau oder Ausgabeschema erhält eine
neue Version. Analyse- und Evaluationsläufe speichern die verwendete Version (`prompt_version`),
damit Ergebnisse eindeutig zuordenbar bleiben.

| Version | Datei | Änderung |
|---|---|---|
| `analysis-v1` | `analysis-v1.ts` | Erste Version: Kategorien, Zusammenfassung, fehlende Angaben, Claims mit wörtlichen Zitaten **vor** dem Entwurf, Widersprüche, Antwortbarkeit (Definition bezogen auf die Wissensbasis), Verbot erfundener Kontakte/Fristen/Zusagen, Daten-Delimiter `<anfrage>`/`<quellen>`, Hinweisliste für eingebettete Anweisungen. |
| `demo-rules-v1` | `../demo/demo-simulator.ts` | Kein Prompt: Versionskennung der regelbasierten Simulation im Demomodus. |

Anmerkung zu `analysis-v1` (01.12.2026): Beim Wechsel von Gemini zu OpenAI wurde das Ausgabeschema
an den Strict-Modus von Structured Outputs angepasst (`additionalProperties: false` je Objekt).
Felder, Reihenfolge, Pflichtangaben und Prompttext sind unverändert. Da bis dahin kein einziger
REAL-Lauf mit `analysis-v1` stattgefunden hat, bleibt die Zuordnung von Ergebnissen eindeutig;
Anbieter und Modell werden je Lauf ohnehin separat gespeichert.

Anmerkung zu `analysis-v1` (02.12.2026): Gemini wurde wieder als (Standard-)Anbieter ergänzt,
OpenAI bleibt umschaltbar. Prompttext und Ausgabeschema sind unverändert; ein Test stellt sicher,
dass das Schema nur Schlüsselwörter verwendet, die Gemini für `responseJsonSchema` unterstützt.
Auch bis dahin hat kein REAL-Lauf stattgefunden.

Anmerkung zu `analysis-v1` (02.12.2026, E-Mail-Verläufe): Bei Anfragen aus dem Postfach, auf die
der Kunde geantwortet hat, enthält der `<anfrage>`-Block den Gesprächstext – alle E-Mails des
Kunden, ab der zweiten mit der Zeile `--- Weitere Nachricht vom <Datum> Uhr ---`. Prompttext,
Ausgabeschema und Version sind unverändert. Die Evaluationsfälle enthalten keine Verläufe; für
solche Anfragen gibt es keine Messung.

Regeln für Änderungen:

1. Prompt nur anhand der **DEV**-Fälle des Evaluationsdatensatzes weiterentwickeln.
2. Danach einmalig auf dem **TEST**-Split messen (`npm run eval:live -- --split TEST`).
3. Neue Version anlegen statt bestehende zu überschreiben.
