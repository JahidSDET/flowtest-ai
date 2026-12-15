import { PipeTransform, UnprocessableEntityException } from '@nestjs/common';
import type { z } from 'zod';

/** Validates request bodies and queries against the same Zod contracts that generate the OpenAPI spec. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new UnprocessableEntityException(
        result.error.issues[0]?.message ?? 'Check the form and try again.',
      );
    }
    return result.data;
  }
}
