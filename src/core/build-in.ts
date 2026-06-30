import { BuiltIn } from 'lubejs/core';

/**
 * SQLite 特有内置关键字(BuiltIn token)。
 *
 * 多数 sqlite 函数与标准操作同名(abs/length/replace/upper/...),
 * VirtualTranslator 直接 `SQL.invokeAsScalar` 即可产出方言 AST,无需在此登记。
 * 此处仅收录需要以 BuiltIn 形式表达的关键字——供 raw 拼接引用、或后续 migrate
 * 阶段(信息架构查询)复用。BuiltIn 是 core 的"系统关键字"AST 节点。
 */
export const SqliteBuildIn = {
  /** sqlite 无 current_database() 函数,以 main 为默认库名 */
  CURRENT_DATABASE: new BuiltIn("'main'"),
  /** sqlite 无 schema,以 main 为默认 schema 名 */
  CURRENT_SCHEMA: new BuiltIn("'main'"),
  /** 当前时间戳(sqlite: CURRENT_TIMESTAMP) */
  NOW: new BuiltIn('CURRENT_TIMESTAMP'),
  /** sqlite 无 lastval,IDENTITY 最后值通过 sqlite_sequence 表查询 */
  LASTVAL: new BuiltIn('last_insert_rowid'),
  /** 随机 UUID: lower(hex(randomblob(16))) */
  GEN_RANDOM_UUID: new BuiltIn('lower(hex(randomblob(16)))'),
} as const;

/**
 * SQLite 日期时间修饰符(datetime modifiers)。
 *
 * sqlite 日期加减用 `datetime(date, '+N days', '+N months', ...)` 形式。
 * 此处集中维护修饰符名,供 VirtualTranslator 的 addDays/addMonths/... 拼接。
 */
export const SQLITE_INTERVAL_UNIT = {
  YEAR: 'years',
  MONTH: 'months',
  DAY: 'days',
  HOUR: 'hours',
  MINUTE: 'minutes',
  SECOND: 'seconds',
} as const;
