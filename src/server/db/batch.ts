import type Database from 'better-sqlite3';
import { SQLITE_MAX_BOUND_PARAMS } from '../../shared/constants';

const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export interface ChunkedInsertOptions {
  table: string;
  columns: readonly string[];
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
  maxParams?: number;
  conflictAction?: 'ABORT' | 'IGNORE' | 'REPLACE';
}

export interface ChunkedInsertResult {
  totalRows: number;
  batchCount: number;
  maxParamsUsedInBatch: number;
}

function assertSafeIdentifier(identifier: string, kind: 'table' | 'column'): void {
  if (!SAFE_IDENTIFIER.test(identifier)) {
    throw new Error(`Invalid SQL ${kind} identifier: ${identifier}`);
  }
}

/**
 * Inserts rows in chunks strictly respecting SQLite / D1's 100 bound-parameter cap per statement.
 * All chunks execute atomically inside a single transaction.
 */
export function chunkedBatchInsert(
  db: Database.Database,
  options: ChunkedInsertOptions
): ChunkedInsertResult {
  const {
    table,
    columns,
    rows,
    maxParams = SQLITE_MAX_BOUND_PARAMS,
    conflictAction = 'ABORT',
  } = options;

  assertSafeIdentifier(table, 'table');
  if (columns.length === 0) {
    throw new Error('chunkedBatchInsert requires at least one column.');
  }
  for (const col of columns) {
    assertSafeIdentifier(col, 'column');
  }
  if (columns.length > maxParams) {
    throw new Error(
      `Row column count (${columns.length}) exceeds maxParams (${maxParams}).`
    );
  }

  if (rows.length === 0) {
    return { totalRows: 0, batchCount: 0, maxParamsUsedInBatch: 0 };
  }

  const rowsPerBatch = Math.floor(maxParams / columns.length);
  const conflictClause =
    conflictAction === 'IGNORE'
      ? 'OR IGNORE '
      : conflictAction === 'REPLACE'
        ? 'OR REPLACE '
        : '';
  const colList = columns.join(', ');
  const singleRowPlaceholder = `(${columns.map(() => '?').join(', ')})`;

  let batchCount = 0;
  let maxParamsUsedInBatch = 0;

  const runTransaction = db.transaction(() => {
    for (let offset = 0; offset < rows.length; offset += rowsPerBatch) {
      const batch = rows.slice(offset, offset + rowsPerBatch);
      const placeholders = batch.map(() => singleRowPlaceholder).join(', ');
      const sql = `INSERT ${conflictClause}INTO ${table} (${colList}) VALUES ${placeholders}`;
      const params: unknown[] = [];

      for (const row of batch) {
        if (row.length !== columns.length) {
          throw new Error(
            `Row length (${row.length}) does not match column count (${columns.length}).`
          );
        }
        for (const value of row) {
          params.push(value);
        }
      }

      if (params.length > maxParams) {
        throw new Error(
          `Batch parameter count (${params.length}) exceeded limit (${maxParams}).`
        );
      }

      db.prepare(sql).run(...params);
      batchCount += 1;
      if (params.length > maxParamsUsedInBatch) {
        maxParamsUsedInBatch = params.length;
      }
    }
  });

  runTransaction();

  return {
    totalRows: rows.length,
    batchCount,
    maxParamsUsedInBatch,
  };
}
