import { ConsoleLogger, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService);
  const isProduction = config.get<string>('NODE_ENV') === 'production';

  // Structured JSON logs in production, human-friendly colored logs otherwise.
  app.useLogger(new ConsoleLogger({ json: isProduction }));
  app.flushLogs();

  configureApp(app);

  const port = config.get<number>('PORT', 3000);
  const prefix = config.get<string>('API_PREFIX', 'api/v1');
  await app.listen(port);

  const logger = new Logger('Bootstrap');
  logger.log(`API listening on http://localhost:${port}/${prefix}`);
  if (config.get<boolean>('SWAGGER_ENABLED', true)) {
    logger.log(`Swagger docs at http://localhost:${port}/docs`);
  }
}

void bootstrap();
