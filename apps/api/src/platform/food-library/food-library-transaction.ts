import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import { isSerializationConflict } from '../../database/serialization-conflict';

export function foodImageChanged() {
  return new ConflictException({
    error: {
      code: 'FOOD_IMAGE_CHANGED',
      message: 'The image changed. Refresh and review it again.',
    },
  });
}

/** Do not retry an approval against metadata the administrator has not seen. */
export async function foodImageTransaction<T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  try {
    return await prisma.$transaction(work, {
      isolationLevel: 'Serializable',
      timeout: 30_000,
    });
  } catch (error: unknown) {
    if (isSerializationConflict(error)) throw foodImageChanged();
    throw error;
  }
}
