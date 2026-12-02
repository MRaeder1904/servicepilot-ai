// Erzeugt die mitgelieferten Beispiel-PDFs reproduzierbar (feste Metadaten-Daten).
//   data/knowledge/einzug-auszug.pdf   – 3 Seiten mit Textebene (Seitenzahlen für Quellenangaben)
//   apps/api/test/fixtures/scan-ohne-text.pdf und e2e/fixtures/scan-ohne-text.pdf
//                                       – nur Grafik, keine Textebene (simuliert einen Scan)
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

const root = path.resolve(import.meta.dirname, '../../..');
const FIXED_DATE = new Date('2026-08-01T08:00:00Z');

const pages = [
  [
    { h: 'Einzug und Auszug – Merkblatt' },
    { p: 'Musterhaus Immobilienverwaltung GmbH · Stand: 01.08.2026' },
    { h2: '1. Einzug' },
    { p: 'Die Wohnungsübergabe beim Einzug findet zu einem mit dem Team Mietservice vereinbarten Termin statt. Dabei wird ein Übergabeprotokoll erstellt, in dem der Zustand der Wohnung und die Zählerstände festgehalten werden. Bitte prüfen Sie das Protokoll sorgfältig, bevor Sie es unterschreiben.' },
    { p: 'Für die Anmeldung beim Bürgeramt benötigen Sie eine Wohnungsgeberbestätigung. Wir stellen sie Ihnen bei der Übergabe aus. Sie können sie auch nachträglich über das Kundenportal anfordern. Die Anmeldung muss innerhalb von zwei Wochen nach dem Einzug erfolgen.' },
    { p: 'Namensschilder für Klingel und Briefkasten werden nach dem Einzug einheitlich durch den Hausmeisterservice angebracht. Bitte teilen Sie uns die gewünschte Schreibweise über das Kundenportal mit.' },
  ],
  [
    { h2: '2. Kündigung und Auszug' },
    { p: 'Die Kündigung des Mietvertrags muss schriftlich erfolgen und von allen im Mietvertrag genannten Personen unterschrieben sein. Eine Kündigung per E-Mail ist nicht ausreichend. Für Mieterinnen und Mieter beträgt die Kündigungsfrist in der Regel drei Monate; maßgeblich sind die Regelungen in Ihrem Mietvertrag.' },
    { p: 'Nach Eingang der Kündigung erhalten Sie eine schriftliche Bestätigung. Den Termin für die Wohnungsübergabe vereinbaren Sie bitte mit dem Team Mietservice; er sollte spätestens am letzten Tag des Mietverhältnisses stattfinden.' },
    { p: 'Bei der Übergabe müssen alle Schlüssel vollständig zurückgegeben werden, einschließlich selbst nachgemachter Schlüssel. Ob und in welchem Umfang Schönheitsreparaturen erforderlich sind, richtet sich nach Ihrem Mietvertrag.' },
  ],
  [
    { h2: '3. Mietkaution' },
    { p: 'Die Mietkaution wird nach dem Auszug abgerechnet, sobald alle Ansprüche aus dem Mietverhältnis feststehen. In der Regel erfolgt die Abrechnung innerhalb von sechs Monaten nach Rückgabe der Wohnung. Steht die Nebenkostenabrechnung für das letzte Mietjahr noch aus, kann ein angemessener Teil der Kaution bis zu deren Erstellung einbehalten werden.' },
    { p: 'Bitte teilen Sie uns für die Rückzahlung eine Bankverbindung schriftlich mit. Rückfragen zur Kautionsabrechnung beantwortet das Team Buchhaltung.' },
  ],
];

function wrap(text, font, size, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function textPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Einzug und Auszug – Merkblatt');
  doc.setAuthor('Musterhaus Immobilienverwaltung GmbH (fiktiv)');
  doc.setProducer('ServicePilot AI Beispieldaten');
  doc.setCreator('generate-sample-pdfs.mjs');
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  pages.forEach((blocks, index) => {
    const page = doc.addPage([595, 842]);
    let y = 780;
    for (const block of blocks) {
      const [kind, text] = Object.entries(block)[0];
      const font = kind === 'p' ? regular : bold;
      const size = kind === 'h' ? 18 : kind === 'h2' ? 13 : 11;
      for (const line of wrap(text, font, size, 495)) {
        page.drawText(line, { x: 50, y, size, font, color: rgb(0.1, 0.15, 0.25) });
        y -= size + 5;
      }
      y -= 12;
    }
    page.drawText(`Seite ${index + 1} von ${pages.length}`, { x: 50, y: 40, size: 9, font: regular, color: rgb(0.4, 0.4, 0.4) });
  });
  return doc.save();
}

async function scanPdf() {
  const doc = await PDFDocument.create();
  doc.setProducer('ServicePilot AI Testdaten');
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  const page = doc.addPage([595, 842]);
  // Only vector shapes, no text objects -> no extractable text layer.
  for (let i = 0; i < 30; i++) {
    page.drawRectangle({ x: 50, y: 760 - i * 22, width: 300 + ((i * 37) % 180), height: 8, color: rgb(0.2, 0.2, 0.2) });
  }
  return doc.save();
}

const write = (target, bytes) => {
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, bytes);
  console.log(`geschrieben: ${path.relative(root, target)}`);
};

write(path.join(root, 'data/knowledge/einzug-auszug.pdf'), await textPdf());
const scan = await scanPdf();
write(path.join(root, 'apps/api/test/fixtures/scan-ohne-text.pdf'), scan);
write(path.join(root, 'e2e/fixtures/scan-ohne-text.pdf'), scan);
