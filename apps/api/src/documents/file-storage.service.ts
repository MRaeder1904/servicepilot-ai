import { Injectable } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppConfig } from '../config/app-config.js';

/** Stores uploaded files on a local (Docker) volume: <UPLOAD_DIR>/<documentId>/<versionId><ext>. */
@Injectable()
export class FileStorageService {
  constructor(private readonly config: AppConfig) {}

  private resolve(relativePath: string): string {
    const root = this.config.uploadDir;
    const full = path.resolve(root, relativePath);
    if (!full.startsWith(root + path.sep)) throw new Error('Ungültiger Speicherpfad.');
    return full;
  }

  async save(documentId: string, versionId: string, extension: string, content: Buffer): Promise<string> {
    const relativePath = path.posix.join(documentId, `${versionId}${extension}`);
    const target = this.resolve(relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    await writeFile(tmp, content);
    await rename(tmp, target); // atomic on the same volume
    return relativePath;
  }

  read(relativePath: string): Promise<Buffer> {
    return readFile(this.resolve(relativePath));
  }
}
