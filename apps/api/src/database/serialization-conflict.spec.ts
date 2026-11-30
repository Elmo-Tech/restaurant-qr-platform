import { Prisma } from '../generated/prisma/client';
import { isSerializationConflict } from './serialization-conflict';

describe('isSerializationConflict', () => {
  it('recognizes Prisma P2034', () => {
    const error = new Prisma.PrismaClientKnownRequestError('conflict', {
      code: 'P2034',
      clientVersion: 'test',
    });
    expect(isSerializationConflict(error)).toBe(true);
  });

  it('recognizes the commit-time DriverAdapterError TransactionWriteConflict', () => {
    const error = new Error('TransactionWriteConflict');
    error.name = 'DriverAdapterError';
    expect(isSerializationConflict(error)).toBe(true);
  });

  it.each(['40001', '40P01'])(
    'recognizes a raw Prisma P2010 PostgreSQL write conflict (%s)',
    (originalCode) => {
      const error = new Prisma.PrismaClientKnownRequestError('raw conflict', {
        code: 'P2010',
        clientVersion: 'test',
        meta: {
          driverAdapterError: {
            cause: { kind: 'TransactionWriteConflict', originalCode },
          },
        },
      });
      expect(isSerializationConflict(error)).toBe(true);
    },
  );

  it('does not retry a raw SQL constraint failure', () => {
    const error = new Prisma.PrismaClientKnownRequestError('raw constraint', {
      code: 'P2010',
      clientVersion: 'test',
      meta: {
        driverAdapterError: {
          cause: { kind: 'ForeignKeyConstraintViolation', originalCode: '23503' },
        },
      },
    });
    expect(isSerializationConflict(error)).toBe(false);
  });

  it('does not treat other errors as a retryable conflict', () => {
    const unique = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const otherAdapter = new Error('SomethingElse');
    otherAdapter.name = 'DriverAdapterError';

    expect(isSerializationConflict(unique)).toBe(false);
    expect(isSerializationConflict(otherAdapter)).toBe(false);
    expect(isSerializationConflict(new Error('TransactionWriteConflict'))).toBe(false);
    expect(isSerializationConflict('TransactionWriteConflict')).toBe(false);
    expect(isSerializationConflict(null)).toBe(false);
  });
});
