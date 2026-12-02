import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { configureApp } from './bootstrap.js';
import { AppConfig } from './config/app-config.js';
import { loadLocalEnvFile } from './config/load-env.js';

async function bootstrap() {
  loadLocalEnvFile();
  const { AppModule } = await import('./app.module.js');
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  app.enableShutdownHooks();

  const config = app.get(AppConfig);
  if (config.env.SWAGGER_ENABLED) {
    const document = new DocumentBuilder()
      .setTitle('ServicePilot AI API')
      .setDescription(
        'REST-API des KI-Support-Copiloten. Authentifizierung über HttpOnly-Session-Cookie; ' +
          'schreibende Anfragen benötigen den Header X-CSRF-Token (Wert des Cookies sp_csrf).',
      )
      .setVersion('1.0.0')
      .addCookieAuth('sp_session')
      .build();
    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, document), {
      jsonDocumentUrl: 'api/openapi.json',
    });
  }

  await app.listen(config.env.PORT, '0.0.0.0');
  new Logger('Bootstrap').log(
    `ServicePilot AI API läuft auf Port ${config.env.PORT} – Modus ${config.mode}` +
      (config.env.SWAGGER_ENABLED ? ' – OpenAPI: /api/docs' : ''),
  );
}

await bootstrap();
