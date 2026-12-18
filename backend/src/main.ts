import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger, ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import { setupSwagger } from './docs/setup-swagger';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Hide Express framework signature from response headers (OWASP)
  app.disable('x-powered-by');

  // Parse Cookie headers into req.cookies for HttpOnly auth tokens
  app.use(cookieParser());

  // Set global API prefix: /api
  app.setGlobalPrefix('api');

  // Validate every request body against its DTO (IMS-08.1, NFR-SEC-02)
  // whitelist: drop fields not in the DTO; transform: apply @Transform (trim) and build DTO instances
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  // CORS Configuration
  const allowedOrigins = process.env.CORS_ORIGIN || 'http://localhost:5173';
  app.enableCors({
    origin: allowedOrigins.includes(',')
      ? allowedOrigins.split(',').map((o) => o.trim())
      : allowedOrigins,
    credentials: true,
  });

  // API documentation page, only when ENABLE_API_DOCS is "true"
  setupSwagger(app);

  const port = process.env.PORT || 5001;
  await app.listen(port);
  logger.log(`NestJS 10 Backend running on http://localhost:${port}/api`);
  logger.log(`Health check: http://localhost:${port}/api/health`);
}

bootstrap();
