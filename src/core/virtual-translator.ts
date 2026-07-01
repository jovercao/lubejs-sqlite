import {
  Binary,
  Condition,
  DbType,
  Expression,
  Field,
  Numeric,
  SQL,
  Scalar,
  ScalarFromDbType,
  Sort,
  Star,
  VirtualTranslator,
  XExpression,
} from 'lubejs/core';
import { sqlifyDbType } from './types';
import { SQLITE_INTERVAL_UNIT } from './build-in';

/**
 * SqliteVirtualTranslator —— 标准操作 → SQLite 方言 AST 翻译器。
 *
 * core 用 VirtualExpression/VirtualStatement/VirtualCondition 三个虚拟节点作跨
 * 方言中间表示;Sqlifier 编译时按 `Reflect.get(this.virtualTranslator, $name)`
 * 动态派发到此处同名方法,把标准操作翻译成**方言 AST**(非 SQL 字符串)。
 *
 * 因此本类 `implements VirtualTranslator`(= core VirtualOperation 接口),方法名
 * 与入参签名与 mysql/mssql/pgsql translator 一一对齐(漏一个 Reflect.get 返回 undefined 即崩);
 * 方法体则产出 sqlite 方言 AST:能用同名函数表达的用 `SQL.invokeAsScalar`(产出
 * ScalarFuncInvoke 节点,交 sqlifier 编译为 `name(args)`),需要运算符语法的
 * (CAST / strftime / julianday / datetime)用 `SQL.raw` 拼接,
 * 子表达式经 `this.sqlifier.sqlifyExpression` 递归编译。
 */
export class SqliteVirtualTranslator implements VirtualTranslator {
  /**
   * @param sqlifier SqliteSqlifier(Task 4 实现)。translate 阶段需借用其
   *   `sqlifyExpression` 把 raw 中的子表达式编译为 SQL 片段。此处暂以 any 标注,
   *   避免与尚未实现的 SqliteSqlifier 类耦合;Task 4 接通后可收紧类型。
   */
  constructor(private readonly sqlifier: any) {}

  /**
   * 把子表达式编译为 SQL 片段,供 raw 拼接。
   */
  private sqlify(expr: XExpression<Scalar>): string {
    return this.sqlifier.sqlifyExpression(
      Expression.ensureExpression(expr)
    ) as string;
  }

  /**
   * 把字面量安全地转义为 SQL 字符串,供 existsTable/existsDatabase 等使用。
   * 暂时用简单的单引号转义,Task 4 接通后可使用 sqlifier 的完整功能。
   */
  private sqlifyLiteral(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
  }

  // ---------------------------------------------------------------- 数据库/schema

  currentDatabase(): Expression<string> {
    // sqlite 无 current_database() 函数,返回 'main'
    return SQL.raw("'main'") as any;
  }

  defaultSchema(): Expression<string> {
    // sqlite 无 schema,返回 'main'
    return SQL.raw("'main'") as any;
  }

  rownum(orders: Sort[], partitions?: Field<any, string>): Expression<number> {
    // sqlite 3.25+ 支持窗口函数 row_number()
    return SQL.invokeAsScalar('row_number', []).over(
      ({ orderBy, partitionBy }) => {
        orderBy(orders);
        if (partitions) {
          partitionBy(partitions);
        }
      }
    ) as any;
  }

  // ---------------------------------------------------------------- 聚合

  count(expr: Star | XExpression<Scalar>): Expression<number> {
    return SQL.invokeAsScalar('count', [expr]) as any;
  }

  avg(expr: XExpression<Numeric>): Expression<Numeric> {
    return SQL.invokeAsScalar('avg', [expr]) as any;
  }

  sum(expr: XExpression<Numeric>): Expression<Numeric> {
    return SQL.invokeAsScalar('sum', [expr]) as any;
  }

  max<T extends Exclude<Scalar, Binary>>(expr: Expression<T>): Expression<T> {
    return SQL.invokeAsScalar('max', [expr]) as any;
  }

  min<T extends Exclude<Scalar, Binary>>(expr: Expression<T>): Expression<T> {
    return SQL.invokeAsScalar('min', [expr]) as any;
  }

  // ---------------------------------------------------------------- 标识列

  identityValue(
    table: XExpression<string>,
    column: XExpression<string>
  ): Expression<number> {
    // sqlite 用 last_insert_rowid() 返回最后插入的 ROWID
    // 注:table/column 参数在 sqlite 语义下未使用,但保留以对齐接口
    return SQL.invokeAsScalar('last_insert_rowid', []) as any;
  }

  // ---------------------------------------------------------------- 类型转换

  /**
   * 类型转换。参数顺序对齐 mysql:`(expr, toType)`(非 mssql 的 `(toType, expr)`)。
   * sqlite 用 `CAST(expr AS type)` 语法。
   */
  convert<T extends DbType>(
    expr: XExpression,
    toType: T
  ): Expression<ScalarFromDbType<T>> {
    const exprSql = this.sqlify(expr as XExpression<Scalar>);
    const typeSql = sqlifyDbType(toType);
    return SQL.raw(`CAST(${exprSql} AS ${typeSql})`) as any;
  }

  // ---------------------------------------------------------------- 日期时间

  now(): Expression<Date> {
    // sqlite CURRENT_TIMESTAMP 返回 'YYYY-MM-DD HH:MM:SS'
    return SQL.raw('CURRENT_TIMESTAMP') as any;
  }

  utcNow(): Expression<Date> {
    // sqlite datetime('now') 返回当前时间
    return SQL.raw("datetime('now')") as any;
  }

  switchTimezone(
    date: XExpression<Date>,
    timeZone: XExpression<string>
  ): Expression<Date> {
    // sqlite 原生不支持时区转换,抛错提示
    throw new Error('SqliteVirtualTranslator.switchTimezone: sqlite does not support timezone conversion natively.');
  }

  /**
   * 格式化日期。sqlite 用 strftime(fmt, date)。
   * 格式串与 mysql 一致(%Y-%m-%d 等),与 pg(to_char)不同。
   */
  formatDate(date: XExpression<Date>, fmt: XExpression<string>): Expression<string> {
    const d = this.sqlify(date);
    const f = this.sqlify(fmt);
    return SQL.raw(`strftime(${f}, ${d})`) as any;
  }

  yearOf(date: XExpression<Date>): Expression<number> {
    return SQL.raw(`cast(strftime('%Y', ${this.sqlify(date)}) as integer)`) as any;
  }

  monthOf(date: XExpression<Date>): Expression<number> {
    return SQL.raw(`cast(strftime('%m', ${this.sqlify(date)}) as integer)`) as any;
  }

  dayOf(date: XExpression<Date>): Expression<number> {
    return SQL.raw(`cast(strftime('%d', ${this.sqlify(date)}) as integer)`) as any;
  }

  /**
   * 日期差。sqlite 用 julianday(end) - julianday(start) 计算天数差。
   * 月/年差用简单近似:天数差 / 30 / 12。
   */
  daysBetween(
    start: XExpression<Date>,
    end: XExpression<Date>
  ): Expression<number> {
    return SQL.raw(
      `cast(julianday(${this.sqlify(end)}) - julianday(${this.sqlify(start)}) as integer)`
    ) as any;
  }

  monthsBetween(
    start: XExpression<Date>,
    end: XExpression<Date>
  ): Expression<number> {
    // 简单近似:天数差 / 30
    return SQL.raw(
      `cast((julianday(${this.sqlify(end)}) - julianday(${this.sqlify(start)})) / 30 as integer)`
    ) as any;
  }

  yearsBetween(
    start: XExpression<Date>,
    end: XExpression<Date>
  ): Expression<number> {
    // 简单近似:天数差 / 365
    return SQL.raw(
      `cast((julianday(${this.sqlify(end)}) - julianday(${this.sqlify(start)})) / 365 as integer)`
    ) as any;
  }

  hoursBetween(
    start: XExpression<Date>,
    end: XExpression<Date>
  ): Expression<number> {
    return SQL.raw(
      `cast((julianday(${this.sqlify(end)}) - julianday(${this.sqlify(start)})) * 24 as integer)`
    ) as any;
  }

  minutesBetween(
    start: XExpression<Date>,
    end: XExpression<Date>
  ): Expression<number> {
    return SQL.raw(
      `cast((julianday(${this.sqlify(end)}) - julianday(${this.sqlify(start)})) * 24 * 60 as integer)`
    ) as any;
  }

  secondsBetween(
    start: XExpression<Date>,
    end: XExpression<Date>
  ): Expression<number> {
    return SQL.raw(
      `cast((julianday(${this.sqlify(end)}) - julianday(${this.sqlify(start)})) * 24 * 60 * 60 as integer)`
    ) as any;
  }

  /**
   * 日期加减。sqlite 用 `datetime(date, '+N days', '+N months', ...)`。
   */
  addDays(
    date: XExpression<Date>,
    days: XExpression<number>
  ): Expression<Date> {
    return SQL.raw(
      `datetime(${this.sqlify(date)}, '+' || ${this.sqlify(days)} || ' ${SQLITE_INTERVAL_UNIT.DAY}')`
    ) as any;
  }

  addMonths(
    date: XExpression<Date>,
    months: XExpression<number>
  ): Expression<Date> {
    return SQL.raw(
      `datetime(${this.sqlify(date)}, '+' || ${this.sqlify(months)} || ' ${SQLITE_INTERVAL_UNIT.MONTH}')`
    ) as any;
  }

  addYears(
    date: XExpression<Date>,
    years: XExpression<number>
  ): Expression<Date> {
    return SQL.raw(
      `datetime(${this.sqlify(date)}, '+' || ${this.sqlify(years)} || ' ${SQLITE_INTERVAL_UNIT.YEAR}')`
    ) as any;
  }

  addHours(
    date: XExpression<Date>,
    hours: XExpression<number>
  ): Expression<Date> {
    return SQL.raw(
      `datetime(${this.sqlify(date)}, '+' || ${this.sqlify(hours)} || ' ${SQLITE_INTERVAL_UNIT.HOUR}')`
    ) as any;
  }

  addMinutes(
    date: XExpression<Date>,
    minutes: XExpression<number>
  ): Expression<Date> {
    return SQL.raw(
      `datetime(${this.sqlify(date)}, '+' || ${this.sqlify(minutes)} || ' ${SQLITE_INTERVAL_UNIT.MINUTE}')`
    ) as any;
  }

  addSeconds(
    date: XExpression<Date>,
    seconds: XExpression<number>
  ): Expression<Date> {
    return SQL.raw(
      `datetime(${this.sqlify(date)}, '+' || ${this.sqlify(seconds)} || ' ${SQLITE_INTERVAL_UNIT.SECOND}')`
    ) as any;
  }

  // ---------------------------------------------------------------- 字符串

  /** 字符串长度。sqlite length() 按字符计。 */
  strlen(str: XExpression<string>): Expression<number> {
    return SQL.invokeAsScalar('length', [str]) as any;
  }

  /**
   * 截取字符串。sqlite substr(str, start [, length]),1-based,与标准一致。
   */
  substr(
    str: XExpression<string>,
    start: XExpression<number>,
    length: XExpression<number>
  ): Expression<string> {
    return SQL.invokeAsScalar('substr', [str, start, length]) as any;
  }

  replace(
    str: XExpression<string>,
    search: XExpression<string>,
    to: XExpression<string>
  ): Expression<string> {
    return SQL.invokeAsScalar('replace', [str, search, to]) as any;
  }

  /** 删除两侧空格。sqlite trim()。 */
  trim(str: XExpression<string>): Expression<string> {
    return SQL.invokeAsScalar('trim', [str]) as any;
  }

  trimEnd(str: XExpression<string>): Expression<string> {
    return SQL.invokeAsScalar('rtrim', [str]) as any;
  }

  upper(str: XExpression<string>): Expression<string> {
    return SQL.invokeAsScalar('upper', [str]) as any;
  }

  lower(str: XExpression<string>): Expression<string> {
    return SQL.invokeAsScalar('lower', [str]) as any;
  }

  /**
   * 查找子串位置。sqlite instr(haystack, needle) 返回 1-based 位置(0=未找到),
   * 无 startAt 形参。未提供 startAt 时直接 instr;提供时从 startAt 截取后查找,
   * 再换算回原坐标(+startAt-1)。
   */
  strpos(
    str: XExpression<string>,
    search: XExpression<string>,
    startAt?: XExpression<number>
  ): Expression<number> {
    if (startAt === undefined) {
      return SQL.invokeAsScalar('instr', [str, search]) as any;
    }
    return SQL.raw(
      `(instr(substr(${this.sqlify(str)}, ${this.sqlify(startAt)}), ${this.sqlify(search)}) + (${this.sqlify(startAt)}) - 1)`
    ) as any;
  }

  // ---------------------------------------------------------------- 数学

  abs<T extends Numeric>(value: XExpression<T>): Expression<T> {
    return SQL.invokeAsScalar('abs', [value]) as any;
  }

  exp<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无 exp() 函数,抛错
    throw new Error('SqliteVirtualTranslator.exp: sqlite does not support exp() function.');
  }

  ceil<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无原生 ceil(),用 cast(round(x + 0.4999999999) as integer) 近似
    return SQL.raw(`cast(round(${this.sqlify(value)} + 0.4999999999) as integer)`) as any;
  }

  floor<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无原生 floor(),用 cast(round(x - 0.4999999999) as integer) 近似
    return SQL.raw(`cast(round(${this.sqlify(value)} - 0.4999999999) as integer)`) as any;
  }

  ln<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无 ln() 函数,抛错
    throw new Error('SqliteVirtualTranslator.ln: sqlite does not support ln() function.');
  }

  log<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无 log() 函数,抛错
    throw new Error('SqliteVirtualTranslator.log: sqlite does not support log() function.');
  }

  pi(): Expression<number> {
    // sqlite 无 pi() 函数,返回近似值
    return SQL.raw('3.141592653589793') as any;
  }

  power<T extends Numeric>(
    a: XExpression<T>,
    b: XExpression<Numeric>
  ): Expression<T> {
    // sqlite 无 power() 函数,抛错
    throw new Error('SqliteVirtualTranslator.power: sqlite does not support power() function.');
  }

  radians<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无 radians() 函数,抛错
    throw new Error('SqliteVirtualTranslator.radians: sqlite does not support radians() function.');
  }

  degrees<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无 degrees() 函数,抛错
    throw new Error('SqliteVirtualTranslator.degrees: sqlite does not support degrees() function.');
  }

  random(): Expression<number> {
    // sqlite random() 返回 -9223372036854775808 到 9223372036854775807 的整数
    // 归一化到 [0, 1) 区间
    return SQL.raw('(random() / 9223372036854775807.0 + 1) / 2') as any;
  }

  round(
    value: XExpression<Numeric>,
    s?: XExpression<Numeric>
  ): Expression<Numeric> {
    if (s === undefined) {
      return SQL.invokeAsScalar('round', [value]) as any;
    }
    return SQL.invokeAsScalar('round', [value, s]) as any;
  }

  sign<T extends Numeric>(value: XExpression<T>): Expression<T> {
    // sqlite 无 sign() 函数,抛错
    throw new Error('SqliteVirtualTranslator.sign: sqlite does not support sign() function.');
  }

  sqrt(value: XExpression<number>): Expression<number> {
    // sqlite 无 sqrt() 函数,抛错
    throw new Error('SqliteVirtualTranslator.sqrt: sqlite does not support sqrt() function.');
  }

  cos(value: XExpression<number>): Expression<number> {
    // sqlite 无 cos() 函数,抛错
    throw new Error('SqliteVirtualTranslator.cos: sqlite does not support cos() function.');
  }

  sin(value: XExpression<number>): Expression<number> {
    // sqlite 无 sin() 函数,抛错
    throw new Error('SqliteVirtualTranslator.sin: sqlite does not support sin() function.');
  }

  tan(value: XExpression<number>): Expression<number> {
    // sqlite 无 tan() 函数,抛错
    throw new Error('SqliteVirtualTranslator.tan: sqlite does not support tan() function.');
  }

  acos(value: XExpression<number>): Expression<number> {
    // sqlite 无 acos() 函数,抛错
    throw new Error('SqliteVirtualTranslator.acos: sqlite does not support acos() function.');
  }

  asin(value: XExpression<number>): Expression<number> {
    // sqlite 无 asin() 函数,抛错
    throw new Error('SqliteVirtualTranslator.asin: sqlite does not support asin() function.');
  }

  atan(value: XExpression<number>): Expression<number> {
    // sqlite 无 atan() 函数,抛错
    throw new Error('SqliteVirtualTranslator.atan: sqlite does not support atan() function.');
  }

  atan2(value: XExpression<number>): Expression<number> {
    // sqlite 无 atan2() 函数,抛错
    throw new Error('SqliteVirtualTranslator.atan2: sqlite does not support atan2() function.');
  }

  cot(value: XExpression<number>): Expression<number> {
    // sqlite 无 cot() 函数,抛错
    throw new Error('SqliteVirtualTranslator.cot: sqlite does not support cot() function.');
  }

  /** 空值替换。sqlite coalesce(value, default)。 */
  nvl<T extends Scalar>(
    value: XExpression<T>,
    defaultValue: XExpression<T>
  ): Expression<T> {
    return SQL.invokeAsScalar('coalesce', [value, defaultValue]) as any;
  }

  // ---------------------------------------------------------------- 存在性判断

  /**
   * 表存在性。sqlite 通过 sqlite_master 表查询。
   */
  existsTable(name: XExpression<string>): Condition {
    const n = typeof name === 'string' ? name : (name as any)?.name ?? String(name);
    const nameSql = this.sqlifyLiteral(n);
    return SQL.raw(
      `EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=${nameSql})`
    ) as any;
  }

  /**
   * 数据库存在性。sqlite 库即文件/连接,无独立 database 概念。
   * migrate-cli 用 existsTargetDatabase 判断目标库是否"已存在且受管理":
   * dropTargetDatabase 后应返回 false(user_version=0),migrate 建表后应返回 true(user_version=1)。
   * 故语义映射为 PRAGMA user_version:CreateDatabase 时置 1,_dropAllTables 时置 0。
   * (此前用 sqlite_master 查用户表,但 getDbSchema 不建表也查表,语义不符)
   */
  existsDatabase(_database: string): Condition {
    return SQL.raw(
      `EXISTS(SELECT 1 FROM pragma_user_version WHERE user_version <> 0)`
    ) as any;
  }

  existsView(name: XExpression<string>): Condition {
    throw new Error(
      'SqliteVirtualTranslator.existsView will be implemented in migrate stage.'
    );
  }

  existsFunction(name: XExpression<string>): Condition {
    throw new Error(
      'SqliteVirtualTranslator.existsFunction will be implemented in migrate stage.'
    );
  }

  existsProcedure(name: XExpression<string>): Condition {
    throw new Error(
      'SqliteVirtualTranslator.existsProcedure will be implemented in migrate stage.'
    );
  }

  existsSequence(name: XExpression<string>): Condition {
    // sqlite 无独立 sequence,IDENTITY 通过 sqlite_sequence 表管理
    throw new Error(
      'SqliteVirtualTranslator.existsSequence: sqlite does not support separate sequences; use AUTOINCREMENT instead.'
    );
  }

  /**
   * 取序列下一个值。sqlite 无独立 sequence,通过 AUTOINCREMENT 自动管理。
   */
  nextValue(sequenceName: XExpression<string>): Expression<Numeric> {
    throw new Error(
      'SqliteVirtualTranslator.nextValue: sqlite does not support separate sequences; use AUTOINCREMENT instead.'
    );
  }
}
