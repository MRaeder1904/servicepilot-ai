// Startet ServicePilot AI mit einem Befehl (`npm start`):
// 1. legt .env aus .env.example an, falls sie fehlt,
// 2. prüft die Konfiguration auf offensichtliche Startfehler,
// 3. startet Docker Desktop, falls Docker nicht läuft (Windows/macOS), und wartet darauf,
// 4. baut und startet den Stack (docker compose up -d --build --wait),
// 5. zeigt Adresse und Zugänge an und öffnet den Browser (nur im interaktiven Terminal).
// Verwendet nur Node-Bordmittel – `npm install` ist für den reinen Start nicht nötig.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const DOCKER_WAIT_SECONDS = 180;

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function readEnv(file) {
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

const dockerReady = () => spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;

function launchDockerDesktop() {
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env.ProgramW6432, 'C:\\Program Files'].filter(Boolean);
    const exe = roots.map((r) => `${r}\\Docker\\Docker\\Docker Desktop.exe`).find((p) => existsSync(p));
    if (!exe) return false;
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
    return true;
  }
  if (process.platform === 'darwin') {
    return spawnSync('open', ['-a', 'Docker'], { stdio: 'ignore' }).status === 0;
  }
  return false;
}

// 1. .env
if (!existsSync('.env')) {
  copyFileSync('.env.example', '.env');
  console.log('• .env aus .env.example erstellt (Demobetrieb, keine Geheimnisse).');
}
const env = readEnv('.env');

// 2. Konfiguration
const provider = env.AI_PROVIDER || 'gemini';
const PROVIDERS = {
  gemini: { key: 'GEMINI_API_KEY', label: 'Google Gemini', hint: 'Kostenlosen Schlüssel erstellen: https://aistudio.google.com/apikey' },
  openai: { key: 'OPENAI_API_KEY', label: 'OpenAI', hint: 'Schlüssel einer OpenAI-API-Organisation (platform.openai.com)' },
};
const selected = PROVIDERS[provider];
if (!selected) fail(`AI_PROVIDER=${provider} ist unbekannt. Erlaubt: gemini oder openai.`);
if (env.AI_MODE === 'real' && !env[selected.key]) {
  fail(
    `AI_MODE=real mit AI_PROVIDER=${provider} ist gesetzt, aber ${selected.key} fehlt in .env.\n` +
      `  ${selected.hint}\n  Schlüssel eintragen oder AI_MODE=demo setzen.`,
  );
}

// 3. Docker
if (spawnSync('docker', ['--version'], { stdio: 'ignore' }).status !== 0) {
  fail('Docker ist nicht installiert oder nicht im PATH. Bitte Docker Desktop installieren: https://docs.docker.com/get-docker/');
}
if (!dockerReady()) {
  if (!launchDockerDesktop()) {
    fail('Docker läuft nicht. Bitte Docker starten und `npm start` erneut ausführen.');
  }
  process.stdout.write('• Docker Desktop wird gestartet – warte auf Docker ');
  const started = Date.now();
  while (!dockerReady()) {
    if (Date.now() - started > DOCKER_WAIT_SECONDS * 1000) {
      console.log('');
      fail(`Docker war nach ${DOCKER_WAIT_SECONDS} s nicht bereit. Docker Desktop prüfen und erneut versuchen.`);
    }
    process.stdout.write('.');
    await delay(3000);
  }
  console.log(` bereit (${Math.round((Date.now() - started) / 1000)} s).`);
}

// 4. Stack
console.log('• Baue und starte Datenbank, API und Weboberfläche (beim ersten Mal einige Minuten) …\n');
const compose = spawnSync('docker', ['compose', 'up', '-d', '--build', '--wait'], { stdio: 'inherit' });
if (compose.status !== 0) {
  fail(
    'Start fehlgeschlagen. Hinweise:\n' +
      '  - Logs ansehen: npm run logs\n' +
      `  - Port belegt? WEB_PORT (${env.WEB_PORT || 8080}) bzw. POSTGRES_PORT (${env.POSTGRES_PORT || 5432}) in .env ändern\n` +
      '  - Sauber neu beginnen (löscht alle Daten): npm run reset, danach npm start',
  );
}

// 5. Ergebnis
const url = `http://localhost:${env.WEB_PORT || 8080}`;
console.log(`\n✔ ServicePilot AI läuft: ${url}`);
console.log(`  Modus: ${env.AI_MODE === 'real' ? `KI-Modus (${selected.label})` : 'Demomodus (keine externen KI-Aufrufe)'}`);
if (env.DEMO_ACCOUNTS_ENABLED === 'true' || env.DEMO_ACCOUNTS_ENABLED === '1') {
  console.log('  Zugänge (nur Demobetrieb):');
  console.log(`    Support: support@servicepilot.demo / ${env.DEMO_SUPPORT_PASSWORD || 'Demo-Support-2026!'}`);
  console.log(`    Admin:   admin@servicepilot.demo / ${env.DEMO_ADMIN_PASSWORD || 'Demo-Admin-2026!'}`);
}
if (env.MAIL_ENABLED === 'true' || env.MAIL_ENABLED === '1') {
  const host = env.MAIL_IMAP_HOST || '–';
  console.log(`  Postfach: ${host}:${env.MAIL_IMAP_PORT || 993} – abrufen in der Anfragenliste, es wird nichts versendet`);
  const profiles = (env.COMPOSE_PROFILES || '').split(',').map((p) => p.trim());
  if (host === 'mail' && !profiles.includes('mail')) {
    console.log('  ⚠ MAIL_IMAP_HOST=mail, aber das Testpostfach läuft nicht: COMPOSE_PROFILES=mail in .env setzen und npm start erneut ausführen.');
  } else if (host === 'mail') {
    console.log('  Beispiel-E-Mails ins Testpostfach legen: npm run mail:demo');
  }
}
console.log('  Stoppen: npm run stop · Logs: npm run logs · Alles zurücksetzen: npm run reset\n');

if (process.stdout.isTTY && !process.env.CI) {
  const opener =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(opener[0], opener[1], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}
