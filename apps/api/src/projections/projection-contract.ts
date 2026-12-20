import { BadRequestException } from '@nestjs/common';
import { describeContractIssues } from '@retiree-plan/shared';
import type { z } from 'zod';

/**
 * Check a posted body against the shared projection contract (ADR 0007). A body that does
 * not match is refused with 400 and one line per problem, instead of reaching the engine and
 * coming back as a NaN projection. Fields the contract does not name are dropped.
 */
export function checkProjectionInput<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new BadRequestException({
      message: 'The projection input does not match the contract.',
      issues: describeContractIssues(parsed.error),
    });
  }
  return parsed.data;
}
