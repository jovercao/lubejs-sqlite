// src/core/types.ts
import {
  Binary, DbType, Decimal, isBinary, ISOLATION_LEVEL,
  Parameter, Raw, Scalar, Time, Uuid,
} from 'lubejs/core';
import { formatDate, formatDateTime, formatTime } from './date-format';

/**
 * 正向映射: DbType -> sqlite DDL 类型字符串。
 * sqlite 动态类型,存储类仅 INTEGER/REAL/TEXT/BLOB(+NUMERIC 亲和度)。
 */
export function sqlifyDbType(type: DbType | Raw): string {
  if (Raw.isRaw(type)) return type.$sql;
  switch (type.type) {
    case 'STRING':
      // sqlite VARCHAR(N) 长度被忽略(亲和度仍 TEXT),保留长度仅为语法兼容
      return type.size === DbType.MAX ? 'TEXT' : `VARCHAR(${type.size})`;
    case 'INT8':
    case 'INT16':
    case 'INT32':
    case 'INT64':
    case 'BOOLEAN':
    case 'ROWFLAG':
      return 'INTEGER';
    case 'BINARY':
      return 'BLOB';
    case 'DATE':
    case 'DATETIME':
    case 'DATETIMEOFFSET':
    case 'TIME':
    case 'UUID':
    case 'JSON':
    case 'LIST':
      return 'TEXT';
    case 'FLOAT32':
    case 'FLOAT64':
      return 'REAL';
    case 'DECIMAL':
      return `NUMERIC(${type.precision}, ${type.scale})`;
    case 'LIST':
      return 'TEXT'; // sqlite 无数组,JSON 文本存
    default:
      throw new Error(`Unsupport data type ${type['type']}`);
  }
}

/**
 * sqlite 原始类型字符串 -> DbType。
 * sqlite 反射类型来自 PRAGMA table_info 的 type 列(声明类型原样)。
 * 类型亲和度:INTEGER 家族/REAL 家族/TEXT 家族/BLOB/NUMERIC。
 */
const rawToDbTypeMap: Record<string, keyof typeof DbType> = {
  integer: 'int32',
  int: 'int32',
  int2: 'int16',
  int8: 'int64',
  bigint: 'int64',
  smallint: 'int16',
  tinyint: 'int8',
  boolean: 'boolean',
  bool: 'boolean',
  real: 'float64',
  double: 'float64',
  'double precision': 'float64',
  float: 'float32',
  text: 'string',
  varchar: 'string',
  char: 'string',
  'character varying': 'string',
  character: 'string',
  clob: 'string',
  blob: 'binary',
  numeric: 'decimal',
  decimal: 'decimal',
  date: 'date',
  datetime: 'datetime',
  timestamp: 'datetime',
  time: 'time',
  uuid: 'uuid',
  json: 'json',
};

const typeReg =
  /^\s*(?<type>[\w ]+?)(?:\((?<p1>\d+)(?:\s*,\s*(?<p2>\d+))?\))?\s*$/i;

export function parseRawDbType(type: string): DbType {
  const matched = typeReg.exec(type);
  if (!matched) throw new Error('Error sqlite data type: ' + type);
  const baseName = matched.groups!.type.toLowerCase().trim();
  const dbTypeKey = rawToDbTypeMap[baseName];
  if (!dbTypeKey)
    throw new Error('Unknown or unsupport sqlite data type: ' + type);
  const factory = DbType[dbTypeKey] as Function;
  const args: unknown[] = [];
  const p1 = matched.groups!.p1;
  const p2 = matched.groups!.p2;
  if (p1 !== undefined) {
    args.push(Number.parseInt(p1));
  } else if (dbTypeKey === 'string' || dbTypeKey === 'binary') {
    args.push(DbType.MAX);
  } else if (dbTypeKey === 'decimal') {
    // 裸 NUMERIC 兜底 precision=10, scale=0
    args.push(10, 0);
  }
  if (p2 !== undefined) args.push(Number.parseInt(p2));
  return Reflect.apply(factory, DbType, args) as DbType;
}

/**
 * 编译字面量为 sqlite SQL 字符串。
 * sqlite 时间用 TEXT(ISO8601);BOOLEAN 存 0/1;BLOB 用 x'hex' 字面量。
 */
export function sqlifyLiteral(value: Scalar, dbType?: DbType): string {
  if (value === undefined)
    throw new Error(`Unsupport db value undefined, pls use null.`);
  if (!dbType) return literalToSql(value);
  if (value === null) return 'NULL';
  switch (dbType.type) {
    case 'STRING':
      return `'${(value as string).replace(/'/g, "''")}'`;
    case 'INT8':
    case 'INT16':
    case 'INT32':
    case 'INT64':
    case 'ROWFLAG':
      return (value as number | bigint).toString();
    case 'BOOLEAN':
      return value ? '1' : '0';
    case 'DATE':
      return `'${formatDate(value as Date)}'`;
    case 'TIME':
      return `'${value instanceof Time ? value.toString() : formatTime(value as Date)}'`;
    case 'DATETIME':
    case 'DATETIMEOFFSET':
      return `'${formatDateTime(value as Date)}'`;
    case 'FLOAT32':
    case 'FLOAT64':
      return (value as number).toString();
    case 'DECIMAL':
      return (value as Decimal).toString();
    case 'BINARY':
      return `x'${Buffer.from(value as Binary).toString('hex')}'`;
    case 'UUID':
      return `'${(value as Uuid).toString().replace(/'/g, "''")}'`;
    case 'JSON':
    case 'LIST':
      return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
  }
}

function literalToSql(value: Scalar): string {
  if (value === undefined)
    throw new Error(`Unsupport db value undefined, pls use null.`);
  if (value === null) return 'NULL';
  const t = typeof value;
  if (t === 'string') return `'${(value as string).replace(/'/g, "''")}'`;
  if (t === 'number' || t === 'bigint') return (value as number | bigint).toString();
  if (t === 'boolean') return value ? '1' : '0';
  if (value instanceof Date) return `'${formatDateTime(value)}'`;
  if (value instanceof Uuid) return `'${value.toString().replace(/'/g, "''")}'`;
  if (value instanceof Time) return `'${value.toString()}'`;
  if (value instanceof Decimal) return value.toString();
  if (isBinary(value)) return `x'${Buffer.from(value).toString('hex')}'`;
  return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
}

/**
 * 准备参数: Date→ISO8601 字符串、Boolean→0/1、Decimal→string、Binary→Buffer。
 */
export function prepareParameter(p: Parameter): any {
  const v = p.value;
  if (v === undefined || v === null) return v;
  if (v instanceof Date) return formatDateTime(v);
  if (v instanceof Decimal) return v.toString();
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isBinary(v)) return Buffer.from(v);
  return v;
}

/**
 * core ISOLATION_LEVEL -> sqlite 隔离级别。
 * sqlite 仅支持 SERIALIZABLE(默认 DEFERRED)与 IMMEDIATE/DEFERRED 锁粒度,
 * 统一映射为 BEGIN 后缀;非 SERIALIZABLE 降级为 DEFERRED(不强制隔离级别)。
 */
export function isolationLevelToSqlite(level: ISOLATION_LEVEL): string {
  switch (level) {
    case ISOLATION_LEVEL.SERIALIZABLE:
      return ''; // sqlite 默认即 SERIALIZABLE(DEFERRED)
    case ISOLATION_LEVEL.READ_COMMIT:
    case ISOLATION_LEVEL.REPEATABLE_READ:
    case ISOLATION_LEVEL.READ_UNCOMMIT:
    case ISOLATION_LEVEL.SNAPSHOT:
      return ''; // sqlite 不支持降级隔离,统一 DEFERRED
  }
  return '';
}
