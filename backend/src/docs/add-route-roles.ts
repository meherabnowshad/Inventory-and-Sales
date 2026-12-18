import { INestApplication } from '@nestjs/common';
import { ModulesContainer, Reflector } from '@nestjs/core';
import { OpenAPIObject } from '@nestjs/swagger';
import { UserRole } from '../auth/constants/roles';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';

// Writes "Who can call it" on every route; called by setup-swagger.ts
export function addRouteRoles(app: INestApplication, document: OpenAPIObject): void {
  const reflector = new Reflector();
  // Operation id ("ProductsController_findAll") to the access text of that route
  const access = new Map<string, string>();

  for (const nestModule of app.get(ModulesContainer).values()) {
    for (const { metatype } of nestModule.controllers.values()) {
      if (!metatype) continue;
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        const handler = metatype.prototype[name];
        if (typeof handler !== 'function') continue;
        // Same rules as AuthGuard and RolesGuard: the method wins over the class
        const targets = [handler, metatype as () => unknown];
        const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
        const roles = reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, targets);
        const text = isPublic
          ? 'Public (no login needed)'
          : roles?.join(', ') || 'Any signed-in user';
        access.set(`${metatype.name}_${name}`, text);
      }
    }
  }

  for (const path of Object.values(document.paths)) {
    for (const operation of Object.values(path) as {
      operationId?: string;
      description?: string;
    }[]) {
      const text = access.get(operation.operationId ?? '');
      if (!text) continue;
      const line = `**Who can call it:** ${text}`;
      operation.description = [line, operation.description].filter(Boolean).join('\n\n');
    }
  }
}
