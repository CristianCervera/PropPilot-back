import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { tr } from './i18n.js';

export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        message: tr('Datos no válidos', 'Invalid data'),
        issues: z.flattenError(result.error),
      });
    }
    return result.data;
  }
}

/**
 * `.partial()` for PATCH bodies that also drops `.default()`s. Zod 4 keeps
 * defaults on optional keys, so a plain partial would turn `{ price }` into
 * `{ price, status: 'borrador', images: [] ... }` and wipe the record.
 */
export function patchSchema<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [
      key,
      field instanceof z.ZodDefault ? field.unwrap() : field,
    ]),
  );
  return z.object(shape).partial() as unknown as z.ZodType<
    Partial<z.output<z.ZodObject<T>>>
  >;
}
