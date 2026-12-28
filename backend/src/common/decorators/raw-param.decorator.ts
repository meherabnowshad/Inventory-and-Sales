import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export const RawParam = createParamDecorator(
  (name: string, context: ExecutionContext): string =>
    context.switchToHttp().getRequest<{ params: Record<string, string> }>().params[name],
);
