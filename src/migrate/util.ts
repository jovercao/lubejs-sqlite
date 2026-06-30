// src/migrate/util.ts
export function normalizeSqliteColumnType(row: any): string { return row?.type ?? ''; }
export function normalizeDefault(expr: string): string { return expr; }
