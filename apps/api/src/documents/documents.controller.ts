import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  type ApiBodyOptions,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { badRequest } from '../common/errors.js';
import { uuidParam } from '../common/validation.js';
import {
  createDocumentSchema,
  listDocumentsQuery,
  updateDocumentSchema,
} from './documents.schemas.js';
import { DocumentsService } from './documents.service.js';

const uploadBody: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: ['file', 'title', 'category'],
    properties: {
      file: { type: 'string', format: 'binary', description: 'PDF, TXT oder Markdown (max. 10 MB)' },
      title: { type: 'string' },
      description: { type: 'string' },
      category: { type: 'string' },
    },
  },
};

function requireFile(file: Express.Multer.File | undefined) {
  if (!file) throw badRequest('FILE_REQUIRED', 'Bitte eine Datei auswählen.');
  return { originalName: file.originalname, buffer: file.buffer };
}

@ApiTags('Wissensbasis')
@ApiCookieAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Wissensdokumente auflisten (paginiert).' })
  list(@Query({ schema: listDocumentsQuery }) query: z.infer<typeof listDocumentsQuery>) {
    return this.documents.list(query);
  }

  @Post()
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @ApiOperation({ summary: 'Dokument hochladen; Verarbeitung startet asynchron (Status PENDING).' })
  create(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body({ schema: createDocumentSchema }) body: z.infer<typeof createDocumentSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.documents.create(body, requireFile(file), user.id);
  }

  @Get(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Dokument mit allen Versionen und Verarbeitungsstatus.' })
  get(@Param('id', { schema: uuidParam }) id: string) {
    return this.documents.get(id);
  }

  @Patch(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Titel, Beschreibung oder Kategorie ändern.' })
  update(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: updateDocumentSchema }) body: z.infer<typeof updateDocumentSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.documents.update(id, body, user.id);
  }

  @Post(':id/archive')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Dokument archivieren (nicht mehr durchsuchbar).' })
  archive(@Param('id', { schema: uuidParam }) id: string, @CurrentUser() user: AuthUser) {
    return this.documents.setStatus(id, 'ARCHIVED', user.id);
  }

  @Post(':id/activate')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Archiviertes Dokument wieder aktivieren.' })
  activate(@Param('id', { schema: uuidParam }) id: string, @CurrentUser() user: AuthUser) {
    return this.documents.setStatus(id, 'ACTIVE', user.id);
  }

  @Post(':id/versions')
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiOperation({ summary: 'Neue Dokumentversion bereitstellen.' })
  addVersion(
    @Param('id', { schema: uuidParam }) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.documents.addVersion(id, requireFile(file), user.id);
  }

  @Post(':id/versions/:versionId/reprocess')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Fehlgeschlagene Verarbeitung erneut starten (idempotent).' })
  reprocess(
    @Param('id', { schema: uuidParam }) id: string,
    @Param('versionId', { schema: uuidParam }) versionId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.documents.reprocess(id, versionId, user.id);
  }

  @Get(':id/versions/:versionId/file')
  @ApiOperation({ summary: 'Originaldatei einer Version herunterladen (für Quellenansicht).' })
  async download(
    @Param('id', { schema: uuidParam }) id: string,
    @Param('versionId', { schema: uuidParam }) versionId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.documents.getFile(id, versionId);
    res.setHeader('Content-Type', file.mimeType.startsWith('text/') ? `${file.mimeType}; charset=utf-8` : file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.buffer);
  }
}

@ApiTags('Wissensbasis')
@ApiCookieAuth()
@Controller('chunks')
export class ChunksController {
  constructor(private readonly documents: DocumentsService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Quellenabschnitt mit Dokumenttitel, Version und Fundstelle.' })
  get(@Param('id', { schema: uuidParam }) id: string) {
    return this.documents.getChunk(id);
  }
}
