import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../config/app-config.js';
import { MailImportService } from './mail-import.service.js';

/**
 * Optional periodic fetch (MAIL_POLL_INTERVAL_SEC > 0). Off in CLI tasks and tests
 * (WORKER_ENABLED=false). Errors are logged and shown on the settings page; the next
 * attempt follows after the regular interval.
 */
@Injectable()
export class MailPoller implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Postfach');
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly config: AppConfig,
    private readonly imports: MailImportService,
  ) {}

  private get intervalMs(): number {
    return this.config.mail.pollIntervalSec * 1000;
  }

  onApplicationBootstrap(): void {
    const mail = this.config.mail;
    if (!mail.enabled || mail.pollIntervalSec === 0 || !this.config.env.WORKER_ENABLED) return;
    this.logger.log(`Postfach wird alle ${mail.pollIntervalSec} s abgerufen.`);
    this.schedule(5_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.imports.idle();
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => void this.tick(), delay);
  }

  private async tick(): Promise<void> {
    try {
      await this.imports.fetch(null);
    } catch (err) {
      this.logger.warn(`Automatischer Abruf fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (!this.stopped) this.schedule(this.intervalMs);
    }
  }
}
