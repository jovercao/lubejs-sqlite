import {
  Binary,
  DbType,
  Decimal,
  isBinary,
  ISOLATION_LEVEL,
  Parameter,
  Raw,
  Scalar,
  Time,
  Uuid,
} from 'lubejs/core';
import {
  formatDate,
  formatDateTime,
  formatIsoDateTimeLocale,
  formatTime,
} from './date-format';


export function parseRawDbType(type: string): DbType {
  type = type.toUpperCase();
  switch (type) {
    case 'INTEGER':
      return DbType.int64;
    case 'TEXT':
      return DbType.string;
    case 'REAL':
      return DbType.float64;
    case 'NONE':
      return DbType.binary;
    default:
      throw new Error(`Unknowne sqlite type ${type}.`)
  }
}

export function sqlifyDbType(type: DbType | Raw): string {
  if (Raw.isRaw(type)) return type.$sql;
  switch (type.type) {
    case 'STRING':
      return `VARCHAR(${type.size === DbType.MAX ? 'MAX' : type.size})`;
    case 'INT8':
      return 'TINYINT';
    case 'INT16':
      return 'SMALLINT';
    case 'INT32':
      return 'INT';
    case 'INT64':
      return 'BIGINT';
    case 'BINARY':
      return `VARBINARY(${type.size === 0 ? 'MAX' : type.size})`;
    case 'BOOLEAN':
      return 'BIT';
    case 'DATE':
      return 'DATE';
    case 'DATETIME':
      return 'DATETIME';
    case 'DATETIMEOFFSET':
      return 'DATETIMEOFFSET(7)';
    case 'TIME':
      return 'TIME(3)';
    case 'FLOAT32':
      return 'REAL';
    case 'FLOAT64':
      return 'FLOAT(53)';
    case 'DECIMAL':
      return `DECIMAL(${type.precision}, ${type.scale})`;
    case 'UUID':
      return 'UNIQUEIDENTIFIER';
    case 'JSON':
    case 'LIST':
      return 'NVARCHAR(MAX)';
    case 'ROWFLAG':
      return 'TIMESTAMP';
    default:
      throw new Error(`Unsupport data type ${type['type']}`);
  }
}

/**
 * 编译字面量
 */
export function sqlifyLiteral(value: Scalar, dbType?: DbType): string {
  if (value === undefined) {
    throw new Error(`Unspport db value undefined, pls use null instead it.`);
  }
  if (!dbType) {
    return literalToSql(value);
    // dbType = Literal.parseValueType(value);
  }
  if (value === null) {
    return 'NULL';
  }

  switch (dbType.type) {
    case 'STRING':
      return "N'" + (value as string).replace(/'/g, "''") + "'";
    case 'INT8':
      return `CAST(${value.toString()} AS TINYINT)`;
    case 'INT16':
      return `CAST(${value.toString()} AS SMALLINT)`;
    case 'INT32':
      return `CAST(${value.toString()} AS INT)`;
    case 'INT64':
      return `CAST(${value.toString()} AS BIGINT)`;
    case 'BOOLEAN':
      return `CAST(${value ? '1' : '0'} AS BIT)`;
    case 'DATE':
      return `CAST('${formatDate(value as Date)}' AS DATE)`;
    case 'TIME':
      return `CAST('${
        value instanceof Time ? value?.toString() : formatTime(value as Date)
      }' AS TIME)`;
    case 'DATETIME':
      return `CAST('${formatDateTime(value as Date)}' AS DATETIME)`;
    case 'DATETIMEOFFSET':
      return `CAST('${formatIsoDateTimeLocale(
        value as Date
      )}' AS DATETIMEOFFSET)`;
    case 'FLOAT32':
      return `CAST(${value.toString()} AS REAL)`;
    case 'FLOAT64':
      return `CAST(${value.toString()} AS FLOAT)`;
    case 'DECIMAL':
      return `CAST(${value.toString()} AS DECIMAL(${dbType.precision}, ${
        dbType.scale
      }))`;
    case 'ROWFLAG':
    case 'BINARY':
      return '0x' + Buffer.from(value as Binary).toString('hex');
    case 'UUID':
      return `CAST('${(value as Uuid).toString()}' AS UNIQUEIDENTIFIER)`;
    case 'JSON':
    case 'LIST':
      return "'" + JSON_TYPE_PATTERN + JSON.stringify(value) + "'";
  }
}

function literalToSql(value: Scalar): string {
  // 为方便JS，允许undefined进入，留给TS语法检查
  if (value === undefined) {
    throw new Error(`Unspport db value undefined, pls use null instead it.`);
  }
  if (value === null) {
    return 'NULL';
  }

  const type = typeof value;

  if (type === 'string') {
    return "N'" + (value as string).replace(/'/g, "''") + "'";
  }

  if (type === 'number' || type === 'bigint') {
    return (value as number | bigint).toString(10);
  }

  if (type === 'boolean') {
    return value ? '1' : '0';
  }

  if (value instanceof Date) {
    return "CAST('" + formatIsoDateTimeLocale(value) + "' AS DATETIMEOFFSET)";
  }

  if (value instanceof Uuid) {
    return "CAST('" + value.toString() + "' AS UNIQUEIDENTIFIER)";
  }

  if (value instanceof Time) {
    return "CAST('" + value.toString() + "' AS TIME)";
  }

  if (value instanceof Decimal) {
    return value.toString();
  }

  if (isBinary(value)) {
    return '0x' + Buffer.from(value).toString('hex');
  }

  // 添加JSON类型标记，以便序列化器识别该标记
  return "'" + JSON_TYPE_PATTERN + JSON.stringify(value) + "'";
}

export function prepareParameter(p: Parameter) {
  let value: any = p.value;
  if (p.direction === 'OUT' || p.direction === 'INOUT') {
    throw new Error(`Sqlite is not support out parameter.`);
  }
  if (value !== undefined && value !== null) {
    switch (p.type.type) {
      case 'TIME':
        if (value instanceof Time) {
          const date = new Date(1970, 0);
          date.setHours(value.hours);
          date.setMinutes(value.minutes);
          date.setSeconds(value.seconds);
          date.setMilliseconds(value.milliSeconds);
          value = date;
        }
        break;
      case 'JSON':
      case 'LIST':
        value = JSON.stringify(value);
        break;
      case 'DECIMAL':
      case 'UUID':
        value = value.toString();
        break;
    }
  }

  return value;
}

export const JSON_TYPE_PATTERN = '';
