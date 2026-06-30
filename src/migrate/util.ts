import { parseRawDbType, sqlifyDbType } from '../core/types';

/**
 * sqlite 反射类型归一化:将 PRAGMA table_info 读到的原始类型字符串转换为
 * 与 sqlifyDbType 输出一致的规范字符串,使 schema 比对时实体(generateSchema → sqlifyType)
 * 与库结构相等。
 *
 * 策略:
 * 1. 用 parseRawDbType 解析原始类型字符串得到 DbType
 * 2. 用 sqlifyDbType 将 DbType 转换回规范字符串
 *
 * 这样即使 sqlite 中声明为 'int' 或 'integer',都会统一为 'INTEGER';
 * 声明为 'varchar(100)' 或 'character varying(100)',都会统一为 'VARCHAR(100)'。
 */
export function normalizeSqliteColumnType(row: any): string {
  const rawType = (row?.type ?? 'TEXT').trim();
  try {
    const dbType = parseRawDbType(rawType);
    return sqlifyDbType(dbType);
  } catch {
    // 解析失败时返回原始字符串(不会影响核心功能)
    return rawType;
  }
}

/**
 * sqlite 默认值归一化:去外层括号与引号。
 * sqlite 默认值可能被括号包裹(如 (42))或单引号包裹(如 'hello')。
 */
export function normalizeDefault(expr: string | null | undefined): string | undefined {
  if (expr === null || expr === undefined) return undefined;
  let s = expr.trim();
  // 去外层括号: (expr) → expr
  if (s.startsWith('(') && s.endsWith(')')) {
    s = s.slice(1, -1).trim();
  }
  // 去外层单引号: 'expr' → expr
  if (s.startsWith("'") && s.endsWith("'")) {
    s = s.slice(1, -1).trim();
  }
  return s || undefined;
}
