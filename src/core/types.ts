export interface DbType {
  type: string;
  length?: number | null;
  unsigned?: boolean | null;
  precision?: number | null;
  scale?: number | null;
  nullable?: boolean;
  comment?: string | null;
  default?: any;
  identity?: {
    seed?: number;
    increment?: number;
    start?: number;
  } | null;
  rowflag?: boolean | null;
  extra?: Record<string, any> | null;
}

export type Scalar = string | number | boolean | Date | null | undefined;

export function sqlifyLiteral(value: Scalar): string {
  if (value === null || value === undefined) {
    return 'NULL';
  }
  if (typeof value === 'number') {
    return value.toString();
  }
  if (typeof value === 'boolean') {
    return value ? '1' : '0';
  }
  if (value instanceof Date) {
    return `'${value.getUTCFullYear()}-${(value.getUTCMonth() + 1).toString().padStart(2, '0')}-${value.getUTCDate().toString().padStart(2, '0')} ${value.getUTCHours().toString().padStart(2, '0')}:${value.getUTCMinutes().toString().padStart(2, '0')}:${value.getUTCSeconds().toString().padStart(2, '0')}.${value.getUTCMilliseconds().toString().padStart(3, '0')}'`;
  }
  if (typeof value === 'string') {
    return `'${value.replace(/'/g, "''").replace(/\\/g, "\\\\")}'`;
  }
  throw new Error(`Unsupported scalar type: ${typeof value}`);
}

export function parseRawDbType(raw: string): Partial<DbType> {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\w+)(?:\(([^)]+)\))?/);
  if (!match) {
    return { type: trimmed.toLowerCase() };
  }
  const [, type, params] = match;
  const result: Partial<DbType> = { type: type.toLowerCase() };

  if (params) {
    const paramList = params.split(',').map(p => p.trim());
    if (paramList.length === 1) {
      result.length = parseInt(paramList[0], 10);
    } else if (paramList.length === 2) {
      result.precision = parseInt(paramList[0], 10);
      result.scale = parseInt(paramList[1], 10);
    }
  }

  return result;
}
