import { OpenAPIObject } from '@nestjs/swagger';

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head'] as const;

// Adds the id box to routes whose id is read by RawParam, which Swagger cannot see; called by setup-swagger.ts
export function addPathParams(document: OpenAPIObject): void {
  for (const [path, item] of Object.entries(document.paths)) {
    // "/api/users/{id}/audit" gives ["id"]
    const names = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
    for (const method of METHODS) {
      const operation = item[method];
      if (!operation) continue;
      const parameters = (operation.parameters ??= []);
      for (const name of names) {
        const listed = parameters.some((p) => 'name' in p && p.in === 'path' && p.name === name);
        if (listed) continue;
        parameters.push({
          name,
          in: 'path',
          required: true,
          description: 'Whole number, 1 or higher',
          schema: { type: 'integer', minimum: 1 },
        });
      }
    }
  }
}
