import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { patchSchema, ZodValidationPipe } from './zod-validation.pipe.js';

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(z.object({ n: z.coerce.number().int() }));

  it('returns the parsed value', () => {
    expect(pipe.transform({ n: '42' })).toEqual({ n: 42 });
  });

  it('throws a 400 with field-level issues', () => {
    try {
      pipe.transform({ n: 'abc' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      const body = (err as BadRequestException).getResponse() as { message: string; issues: { fieldErrors: Record<string, string[]> } };
      expect(body.message).toBe('Datos no válidos');
      expect(body.issues.fieldErrors.n).toHaveLength(1);
    }
  });
});

describe('patchSchema', () => {
  const schema = z.object({
    title: z.string().min(3),
    status: z.enum(['borrador', 'disponible']).default('borrador'),
    tags: z.array(z.string()).default([]),
  });
  const patch = patchSchema(schema);

  it('keeps only the fields that were sent (no defaults filled in)', () => {
    expect(patch.parse({ title: 'Nuevo título' })).toEqual({ title: 'Nuevo título' });
    expect(patch.parse({})).toEqual({});
  });

  it('still validates the fields that are present', () => {
    expect(patch.safeParse({ status: 'vendido' }).success).toBe(false);
    expect(patch.safeParse({ title: 'ab' }).success).toBe(false);
  });
});
