import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { addRouteRoles } from './add-route-roles';

// Builds /api/docs; called by src/main.ts and test/swagger-docs.api.spec.ts
export function setupSwagger(app: INestApplication): void {
  // Off unless the flag is exactly "true", so production stays off even with this code deployed
  if (process.env.ENABLE_API_DOCS !== 'true') return;

  const config = new DocumentBuilder()
    .setTitle('SmartMart API')
    .setDescription('All backend routes, for QA and developers')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  addRouteRoles(app, document);
  // useGlobalPrefix puts the page under "api": /api/docs
  SwaggerModule.setup('docs', app, document, { useGlobalPrefix: true });
}
