import { Prisma } from '../generated/prisma/client';

/**
 * Postgres serialization/write conflicts require restarting the whole
 * transaction (or returning an explicit conflict for reviewed decisions).
 * Prisma reports ORM conflicts as P2034. With the pg adapter, a raw
 * SELECT ... FOR SHARE/UPDATE can instead fail as P2010 wrapping a
 * TransactionWriteConflict; a COMMIT failure may surface the adapter
 * error directly. Never classify arbitrary raw SQL failures as conflicts.
 */
export function isSerializationConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034') return true;
    if (error.code === 'P2010') {
      const adapter = error.meta?.driverAdapterError as
        | { cause?: { kind?: string; originalCode?: string } }
        | undefined;
      return (
        adapter?.cause?.kind === 'TransactionWriteConflict' &&
        (adapter.cause.originalCode === '40001' ||
          adapter.cause.originalCode === '40P01')
      );
    }
  }
  return (
    error instanceof Error &&
    error.name === 'DriverAdapterError' &&
    error.message === 'TransactionWriteConflict'
  );
}
