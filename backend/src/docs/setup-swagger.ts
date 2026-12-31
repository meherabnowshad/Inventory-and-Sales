import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { addPathParams } from './add-path-params';
import { addRouteRoles } from './add-route-roles';

// Swagger UI version installed with @nestjs/swagger; test/swagger-docs.api.spec.ts fails if this drifts from it
const SWAGGER_UI_VERSION = '5.18.2';
// Vercel does not ship the Swagger UI files with the backend (blank page on staging, 18 Dec), so the browser loads them from this CDN
const SWAGGER_UI_CDN = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}`;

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
  // RawParam ids are invisible to Swagger, so the id box is added here (TC-POA-017)
  addPathParams(document);
  // useGlobalPrefix puts the page under "api": /api/docs
  SwaggerModule.setup('docs', app, document, {
    useGlobalPrefix: true,
    customCssUrl: `${SWAGGER_UI_CDN}/swagger-ui.css`,
    customJs: [
      `${SWAGGER_UI_CDN}/swagger-ui-bundle.js`,
      `${SWAGGER_UI_CDN}/swagger-ui-standalone-preset.js`,
    ],
  });
}
