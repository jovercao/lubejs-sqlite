/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Sqlifier,
  SqlOptions,
  DbType,
  Select,
  Parameter,
  Scalar,
  Insert,
  Update,
  Delete,
  SQL_SYMBOLE_TABLE_MEMBER,
  CreateIndex,
  AlterFunction,
  CreateFunction,
  AlterProcedure,
  AlterTable,
  CreateProcedure,
  CreateTable,
  ProcedureParameter,
  CreateSequence,
  DropSequence,
  Annotation,
  Break,
  Continue,
  If,
  While,
  Execute,
  AlterDatabase,
  CreateDatabase,
  DropDatabase,
  DropProcedure,
  DropFunction,
  DropIndex,
  XObjectName,
  ObjectName,
  Raw,
  ColumnDeclareForAlter,
  ColumnDeclareForAdd,
  PrimaryKey,
  UniqueKey,
  ForeignKey,
  CheckConstraint,
  isDbType,
  FunctionParameter,
  Block,
  Declare,
  TableVariant,
  Variant,
  DropTable,
  DropView,
  CreateSchema,
  DropSchema,
  Command,
  SqlCommand,
  QueryResult,
} from 'lubejs/core';
import { SqliteVirtualTranslator } from './virtual-translator';
import { sqlifyDbType, parseRawDbType, sqlifyLiteral } from './types';

export type SqliteSqlOptions = SqlOptions;

/**
 * 默认编译选项 —— SQLite 方言。
 *
 * 与 mysql/mssql 的关键差异:
 * - 标识符:双引号 "name"(sqlite 原生支持),内部 " 转义为 ""(由 quoted() 全局正则处理)。
 * - 参数占位:sqlite 原生 ? 位置占位(覆盖 sqlifyParameter,详见方法注释)。
 * - defaultSchema:sqlite 无 schema,返回 'main'(兼容接口)。
 */
export const DefaultSqlOptions: SqliteSqlOptions = {
  defaultSchema: 'main',

  strict: true,

  quotedLeft: '"',
  quotedRight: '"',

  // sqlite 用 ? 位置占位
  parameterPrefix: '?',

  statementEnd: ';',

  variantPrefix: '',

  setsAliasJoinWith: 'AS',

  parameterOutWord: 'OUT',

  fieldAliasJoinWith: 'AS',
};

export class SqliteSqlifier extends Sqlifier {
  readonly virtualTranslator = new SqliteVirtualTranslator(this);

  constructor(options?: SqliteSqlOptions) {
    super(Object.assign({}, DefaultSqlOptions, options));
  }

  /**
   * 标识符引用:双引号包裹,内部 " 全局转义为 ""。
   *
   * 覆盖基类:基类 quoted 用 String.replace(只替换首个 "),对含多个 " 的名字会漏转义。
   * sqlite 标识符内 " 必须全部转义为 "",故用全局正则。
   */
  quoted(name: string): string {
    if (this.options.strict) {
      return '"' + name.replace(/"/g, '""') + '"';
    }
    return name;
  }

  /**
   * 参数占位:SQLite 原生 ? 位置占位。
   *
   * 基类 sqlifyParameterName 产 `parameterPrefix + $name`,
   * sqlite 直接用 ? 位置占位,不命名。
   */
  protected sqlifyParameter(
    param: Parameter<Scalar, string>,
    params: Parameter<Scalar, string>[]
  ): string {
    if (!params) {
      throw new Error(`Params must provide when use parameter`);
    }
    params.push(param);
    return '?';
  }

  /**
   * 解析对象名:sqlite 无 schema,直接返回名字。
   */
  private parseQuotedName(name: string): string {
    if (
      name.startsWith(this.options.quotedLeft) &&
      name.endsWith(this.options.quotedRight)
    ) {
      return name.substr(1, name.length - 2);
    }
    return name.replace(this.escapeDotReg, '.');
  }

  private escapeDotReg = /(?<!\\)\./g;
  parseObjectName(name: XObjectName): ObjectName {
    if (typeof name === 'string') {
      const [n, schema] = name.split(/(?<!\\)\./g).reverse();
      return {
        name: this.parseQuotedName(n),
        schema: schema && this.parseQuotedName(schema),
      };
    }
    return name;
  }

  sqlifyType(type: DbType | Raw): string {
    if (Raw.isRaw(type)) return type.$sql;
    return sqlifyDbType(type);
  }

  parseRawType(type: string): DbType {
    return parseRawDbType(type);
  }

  public sqlifyLiteral(literal: Scalar | Raw, dbType?: DbType): string {
    if (Raw.isRaw(literal)) {
      return literal.$sql;
    }
    return sqlifyLiteral(literal, dbType);
  }

  protected sqlifyDirection(direction: any): string {
    if (direction === 'IN') {
      return '';
    }
    // sqlite 无存储过程/函数参数方向,返回空
    return '';
  }

  // --------------------------------------------------------------------------
  // CREATE / DROP TABLE
  // --------------------------------------------------------------------------

  sqlifyCreateTable(statement: CreateTable): SqlCommand {
    this.assertAst(statement.$body, 'CreateTable statement body not found.');
    const tableName = this.sqlifyObjectName(statement.$name);
    const ifNotExists =
      statement.$behavior === 'CREATE_IF_NOT_EXISTS' ? 'IF NOT EXISTS ' : '';

    // 找出所有 identity 列名，用于避免重复 PRIMARY KEY
    const identityColNames = new Set<string>();
    for (const member of statement.$body) {
      if (ColumnDeclareForAdd.isColumnDeclareForAdd(member) && member.$identity) {
        identityColNames.add(member.$name);
      }
    }

    let sql = `CREATE TABLE ${ifNotExists}${tableName} (`;
    sql += statement.$body
      .filter((member: any) => {
        // 如果是 PrimaryKey 且其列全部在 identityColNames 中，跳过（避免重复 PRIMARY KEY）
        if (PrimaryKey.isPrimaryKey(member)) {
          this.assertAst(member.$columns, 'Primary key columns not found.');
          const allColsAreIdentity = member.$columns.every(
            (col: any) => identityColNames.has(col.name)
          );
          return !allColsAreIdentity;
        }
        return true;
      })
      .map((member: any) => this.sqlifyTableMember(member))
      .filter((sql: string) => sql.length > 0) // 过滤掉空字符串
      .join(',\n  ');
    sql += ')';
    return { sql };
  }

  protected sqlifyDropTable(statement: DropTable): SqlCommand {
    const name = this.sqlifyObjectName(statement.$name);
    const ifExists =
      statement.$behavior === 'DROP_IF_EXISTS' ? 'IF EXISTS ' : '';
    return { sql: `DROP TABLE ${ifExists}${name}` };
  }

  protected sqlifyAlterTable(statement: AlterTable<string>): SqlCommand {
    // sqlite ALTER TABLE 仅支持: RENAME TABLE / RENAME COLUMN / ADD COLUMN / DROP COLUMN(3.35+)。
    // 不支持 ADD CONSTRAINT / DROP CONSTRAINT(表级 FK/PK/UNIQUE/CHECK)。
    // core sync 分两步建表(先表后 FK 避循环依赖),第二步 alter add FK 在 sqlite 不可行——
    // FK 应在建表时内联(sqlifyCreateTable 已处理),alter 阶段的表级约束成员跳过(警告)。
    const addColumns: string[] = [];
    if (statement.$adds) {
      for (const member of statement.$adds) {
        if (ColumnDeclareForAdd.isColumnDeclareForAdd(member)) {
          addColumns.push(this.sqlifyTableMember(member));
        } else {
          // ForeignKey/PrimaryKey/UniqueKey/Check 等表级约束:sqlite 不支持后加,跳过
          console.warn(
            `[lubejs-sqlite] ALTER TABLE ADD CONSTRAINT 跳过:sqlite 不支持后加表级约束(FK 应在建表时内联)。table=${this.sqlifyObjectName(statement.$name)}`
          );
        }
      }
    }
    let sql = `ALTER TABLE ${this.sqlifyObjectName(statement.$name)}`;
    if (addColumns.length > 0) {
      sql += ' ADD ' + addColumns.join(',\n  ');
    }
    if (statement.$drop) {
      sql += ' DROP ';
      if (statement.$drop.$kind === SQL_SYMBOLE_TABLE_MEMBER.COLUMN) {
        sql += ` COLUMN ${this.quoted(statement.$drop.$name)}`;
      } else {
        // sqlite 不支持直接 DROP CONSTRAINT
        throw new Error('Sqlite does not support dropping constraints directly.');
      }
    }
    if (statement.$alterColumn) {
      // sqlite 不支持 ALTER COLUMN(仅支持重命名表、重命名列、添加列)
      throw new Error('Sqlite does not support ALTER COLUMN; recreate table instead.');
    }
    // 无有效子句(adds 全是表级约束被跳过,且无 drop/alterColumn):返回空 SQL,connection 层跳过
    if (addColumns.length === 0 && !statement.$drop && !statement.$alterColumn) {
      return { sql: '' };
    }
    return { sql };
  }

  /**
   * 编译建表/加列的成员(列声明或表约束)。
   * sqlite 方言点:
   * - identity 列: "col" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT
   * - 默认值: DEFAULT <expr>
   * - 计算列: GENERATED ALWAYS AS (<expr>) STORED(sqlite 3.31+)
   * - comment:忽略(sqlite 无 COMMENT)
   */
  protected sqlifyTableMember(
    member: ColumnDeclareForAlter | ColumnDeclareForAdd | any
  ): string {
    if (ColumnDeclareForAlter.isColumnDeclareForAlter(member)) {
      let sql = `${this.quoted(member.$name)} ${this.sqlifyType(
        member.$dbType
      )}`;
      if (member.$nullable !== undefined) {
        sql += member.$nullable ? ' NULL' : ' NOT NULL';
      }
      return sql;
    }

    if (ColumnDeclareForAdd.isColumnDeclareForAdd(member)) {
      // 验证:sqlite AUTOINCREMENT 仅允许 INTEGER 类型
      if (member.$identity && !Raw.isRaw(member.$dbType)) {
        const integerTypes = ['INT8', 'INT16', 'INT32', 'INT64', 'BOOLEAN', 'ROWFLAG'];
        if (!integerTypes.includes(member.$dbType.type)) {
          throw new Error(
            `sqlite AUTOINCREMENT requires INTEGER type, got: ${member.$dbType.type}`
          );
        }
      }

      let sql = `${this.quoted(member.$name)} ${this.sqlifyType(
        member.$dbType
      )}`;
      if (member.$nullable !== undefined) {
        sql += member.$nullable ? ' NULL' : ' NOT NULL';
      }
      if (member.$identity) {
        // sqlite AUTOINCREMENT 仅对 INTEGER PRIMARY KEY 有效
        // 需要确保类型为 INTEGER,且 PRIMARY KEY 与 AUTOINCREMENT 一起
        // 注意:sqlite 一个表仅允许一个 AUTOINCREMENT 列,且必须是 INTEGER PRIMARY KEY
        sql += ' PRIMARY KEY AUTOINCREMENT';
      }
      if (member.$default) {
        sql += ` DEFAULT ${this.sqlifyExpression(member.$default)}`;
      }
      if (member.$calculate) {
        // sqlite 3.31+ 支持生成列: GENERATED ALWAYS AS (<expr>) STORED
        sql += ` GENERATED ALWAYS AS (${this.sqlifyExpression(
          member.$calculate
        )}) STORED`;
      }
      if (member.$check) {
        sql += ` CHECK(${this.sqlifyCondition(member.$check)})`;
      }
      if (member.$primaryKey && !member.$identity) {
        // identity 已包含 PRIMARY KEY,避免重复
        sql += ' PRIMARY KEY';
      }
      // comment 忽略(sqlite 无 COMMENT)
      return sql;
    }

    if (PrimaryKey.isPrimaryKey(member)) {
      this.assertAst(member.$columns, 'Primary key columns not found.');
      return (
        (member.$name ? `CONSTRAINT ${this.quoted(member.$name)} ` : '') +
        `PRIMARY KEY(${member.$columns
          .map((col: any) => this.quoted(col.name))
          .join(', ')})`
      );
    }

    if (UniqueKey.isUniqueKey(member)) {
      this.assertAst(member.$columns, 'Unique key columns not found.');
      return (
        (member.$name ? `CONSTRAINT ${this.quoted(member.$name)} ` : '') +
        `UNIQUE(${member.$columns
          .map((col: any) => this.quoted(col.name))
          .join(', ')})`
      );
    }

    if (ForeignKey.isForeignKey(member)) {
      this.assertAst(member.$columns, 'Foreign key columns not found.');
      this.assertAst(
        member.$referenceTable,
        'Foreign key reference table not found.'
      );
      this.assertAst(
        member.$referenceColumns,
        'Foreign key reference columns not found.'
      );
      return (
        (member.$name ? `CONSTRAINT ${this.quoted(member.$name)} ` : '') +
        `FOREIGN KEY(${member.$columns
          .map((col: any) => this.quoted(col))
          .join(', ')}) REFERENCES ${this.sqlifyObjectName(
          member.$referenceTable
        )}(${member.$referenceColumns
          .map((col: any) => this.quoted(col))
          .join(', ')})`
      );
    }

    if (CheckConstraint.isCheckConstraint(member)) {
      return (
        (member.$name ? `CONSTRAINT ${this.quoted(member.$name)} ` : '') +
        `CHECK (${this.sqlifyCondition(member.$sql)})`
      );
    }
    // 对于不认识的成员,返回空字符串
    return '';
  }

  // --------------------------------------------------------------------------
  // INSERT (无 OVERRIDING SYSTEM VALUE,无 setval)
  // --------------------------------------------------------------------------

  /**
   * 重写以移除 pgsql 的 OVERRIDING SYSTEM VALUE。
   * sqlite 不需要,显式插入 identity 列值直接插入即可。
   */
  protected internalSqlifyInsert(insert: Insert, params?: Parameter[]): string {
    const { $table, $values, $fields, $with } = insert;
    let sql = '';
    if ($with) {
      sql += this.sqlifyWith($with, params);
    }
    sql += 'INSERT INTO ';
    if ($table.$alias) {
      throw new Error('Insert statements do not allow aliases on table.');
    }
    sql += this.sqlifyRowsetName($table);

    if ($fields) {
      sql +=
        '(' +
        $fields.map((field: any) => this.sqlifyInsertField(field)).join(', ') +
        ')';
    }

    // sqlite 无 OVERRIDING SYSTEM VALUE,移除相关逻辑

    this.assertAst($values);
    if (Array.isArray($values)) {
      sql += ' VALUES';
      sql += $values
        .map(
          (row: any) =>
            '(' +
            row.map((expr: any) => this.sqlifyExpression(expr, params)).join(', ') +
            ')'
        )
        .join(', ');
    } else {
      sql += ' ' + this.internalSqlifySelect($values, params);
    }
    return sql;
  }

  /**
   * 重写以移除 pgsql 的 setval 追加逻辑。
   * sqlite AUTOINCREMENT 自动处理,不需要手动重置序列。
   */
  protected sqlifyInsert(insert: Insert): SqlCommand {
    // 直接调用基类,不追加任何额外 SQL
    return super.sqlifyInsert(insert) as SqlCommand;
  }

  // --------------------------------------------------------------------------
  // DELETE (sqlite 3.33+ 支持 USING)
  // --------------------------------------------------------------------------

  /**
   * 方言特化:SQLite 3.33+ DELETE 语法:
   *   DELETE FROM <table> [AS <alias>] [USING <other>...] [WHERE ...]
   *
   * 与 pgsql 一致,保留实现。
   */
  protected sqlifyDelete(del: Delete): SqlCommand {
    const params: Parameter[] = [];
    const { $table, $froms, $joins, $where, $with } = del as any;
    let sql = '';
    if ($with) {
      sql += this.sqlifyWith($with, params);
    }
    sql += 'DELETE FROM ';
    if ($table) {
      if ($table.$alias) {
        sql +=
          this.sqlifyObjectName($table.$name) +
          ' AS ' +
          this.quoted($table.$alias);
      } else {
        sql += this.sqlifyRowsetName($table);
      }
    }

    // sqlite 3.33+ 支持 USING,与 pg 一致
    const usingTables: string[] = [];
    const whereParts: string[] = [];
    if ($froms && $froms.length > 0) {
      usingTables.push(
        ...$froms.map((t: any) => this.sqlifyFrom(t, params))
      );
    }
    if ($joins && $joins.length > 0) {
      for (const j of $joins) {
        if (Raw.isRaw(j)) {
          usingTables.push(j.$sql);
          continue;
        }
        usingTables.push(this.sqlifyFrom(j.$table, params));
        if (j.$on) {
          whereParts.push(this.sqlifyCondition(j.$on, params));
        }
      }
    }
    if (usingTables.length > 0) {
      sql += ' USING ' + usingTables.join(', ');
    }
    if ($where) {
      whereParts.push(this.sqlifyCondition($where, params));
    }
    if (whereParts.length > 0) {
      sql += ' WHERE ' + whereParts.join(' AND ');
    }
    return { sql, params: Array.from(params) };
  }

  // --------------------------------------------------------------------------
  // UPDATE (sqlite 3.33+ 支持 FROM)
  // --------------------------------------------------------------------------

  /**
   * 方言特化:SQLite 3.33+ UPDATE 语法:
   *   UPDATE <table>[ AS <alias>] SET ... [FROM <other>...] [WHERE ...]
   *
   * 与 pgsql 一致,保留实现。
   */
  protected sqlifyUpdate(update: Update): SqlCommand {
    const params: Parameter[] = [];
    const { $table, $sets, $with, $where, $froms, $joins } = update as any;
    let sql = '';
    if ($with) {
      sql += this.sqlifyWith($with, params);
    }
    sql += 'UPDATE ';
    if ($table) {
      if ($table.$alias) {
        sql +=
          this.sqlifyObjectName($table.$name) +
          ' AS ' +
          this.quoted($table.$alias);
      } else {
        sql += this.sqlifyRowsetName($table);
      }
    }

    this.assertAst($sets, 'Update statement set clauses not found.');
    sql +=
      ' SET ' +
      $sets
        .map((assign: any) => {
          // sqlite SET 目标列无特殊限制,标准处理
          const left = assign.left;
          let leftSql: string;
          if (Raw.isRaw(left)) {
            leftSql = left.$sql;
          } else if (left && typeof left.$name === 'string') {
            leftSql = this.quoted(left.$name);
          } else {
            leftSql = this.sqlifyExpression(left, params);
          }
          return leftSql + ' = ' + this.sqlifyExpression(assign.right, params);
        })
        .join(', ');

    // sqlite 3.33+ 支持 FROM,与 pg 一致
    const fromTables: string[] = [];
    const whereParts: string[] = [];
    if ($froms && $froms.length > 0) {
      fromTables.push(
        ...$froms
          .filter((t: any) => t !== $table)
          .map((t: any) => this.sqlifyFrom(t, params))
      );
    }
    if ($joins && $joins.length > 0) {
      for (const j of $joins) {
        if (Raw.isRaw(j)) {
          fromTables.push(j.$sql);
          continue;
        }
        fromTables.push(this.sqlifyFrom(j.$table, params));
        if (j.$on) {
          whereParts.push(this.sqlifyCondition(j.$on, params));
        }
      }
    }
    if (fromTables.length > 0) {
      sql += ' FROM ' + fromTables.join(', ');
    }
    if ($where) {
      whereParts.push(this.sqlifyCondition($where, params));
    }
    if (whereParts.length > 0) {
      sql += ' WHERE ' + whereParts.join(' AND ');
    }
    return { sql, params: Array.from(params) };
  }

  // --------------------------------------------------------------------------
  // INDEX
  // --------------------------------------------------------------------------

  protected sqlifyCreateIndex(statement: CreateIndex): SqlCommand {
    let sql = 'CREATE ';
    if (statement.$unique) {
      sql += 'UNIQUE ';
    }
    if ((statement as any).$behavior === 'CREATE_IF_NOT_EXISTS') {
      sql += 'INDEX IF NOT EXISTS ';
    } else {
      sql += 'INDEX ';
    }
    this.assertAst(statement.$name, `Index name not found.`);
    this.assertAst(statement.$table, `Index on table not found.`);
    this.assertAst(statement.$columns, `Index columns not found.`);
    sql += `${this.sqlifyObjectName(
      statement.$name
    )} ON ${this.sqlifyObjectName(statement.$table)}(${statement.$columns
      .map((col: any) => `${this.quoted(col.name)} ${col.sort || ''}`.trim())
      .join(', ')})`;
    // comment 忽略(sqlite 无 COMMENT ON INDEX)
    return { sql };
  }

  protected sqlifyDropIndex(index: DropIndex): SqlCommand {
    // sqlite: DROP INDEX [IF EXISTS] <name>
    const ifExists =
      (index as any).$behavior === 'DROP_IF_EXISTS' ? 'IF EXISTS ' : '';
    const name = this.sqlifyObjectName(index.$name);
    return { sql: `DROP INDEX ${ifExists}${name}` };
  }

  // --------------------------------------------------------------------------
  // VIEW
  // --------------------------------------------------------------------------

  protected sqlifyDropView(statement: DropView): SqlCommand {
    const name = this.sqlifyObjectName(statement.$name);
    const ifExists =
      statement.$behavior === 'DROP_IF_EXISTS' ? 'IF EXISTS ' : '';
    return { sql: `DROP VIEW ${ifExists}${name}` };
  }

  // --------------------------------------------------------------------------
  // PROCEDURE / FUNCTION (sqlite 无存储过程)
  // --------------------------------------------------------------------------

  protected sqlifyProcedureParameter(param: ProcedureParameter): string {
    // sqlite 无存储过程,抛错
    throw new Error('Sqlite does not support stored procedures.');
  }

  protected sqlifyProcedureParameters(params?: ProcedureParameter[]): string {
    throw new Error('Sqlite does not support stored procedures.');
  }

  protected sqlifyFunctionParameter(param: FunctionParameter): string {
    throw new Error('Sqlite does not support user-defined functions in this context.');
  }

  protected sqlifyFunctionParameters(params?: FunctionParameter[]): string {
    throw new Error('Sqlite does not support user-defined functions in this context.');
  }

  protected sqlifyCreateProcedure(statement: CreateProcedure): SqlCommand {
    throw new Error('Sqlite does not support stored procedures.');
  }

  protected sqlifyAlterProcedure(statement: AlterProcedure): SqlCommand {
    throw new Error('Sqlite does not support stored procedures.');
  }

  protected sqlifyDropProcedure(statement: DropProcedure): SqlCommand {
    throw new Error('Sqlite does not support stored procedures.');
  }

  protected sqlifyCreateFunction(statement: CreateFunction): SqlCommand {
    throw new Error('Sqlite does not support user-defined functions in this context.');
  }

  protected sqlifyAlterFunction(statement: AlterFunction): SqlCommand {
    throw new Error('Sqlite does not support user-defined functions in this context.');
  }

  protected sqlifyDropFunction(statement: DropFunction): SqlCommand {
    throw new Error('Sqlite does not support user-defined functions in this context.');
  }

  private sqlifyFunctionReturnType(
    returns: any
  ): string {
    throw new Error('Sqlite does not support user-defined functions in this context.');
  }

  // --------------------------------------------------------------------------
  // SEQUENCE (sqlite 无独立 sequence)
  // --------------------------------------------------------------------------

  protected sqlifyCreateSequence(statement: CreateSequence): SqlCommand {
    throw new Error('Sqlite does not support separate sequences; use AUTOINCREMENT instead.');
  }

  protected sqlifyDropSequence(statement: DropSequence): SqlCommand {
    throw new Error('Sqlite does not support separate sequences; use AUTOINCREMENT instead.');
  }

  // --------------------------------------------------------------------------
  // DATABASE / SCHEMA (sqlite 无 schema,库即文件)
  // --------------------------------------------------------------------------

  protected sqlifyCreateDatabase(statement: CreateDatabase): SqlCommand {
    // sqlite 数据库即文件,CREATE DATABASE 无意义,抛错或由 Connection 层处理
    throw new Error('Sqlite does not support CREATE DATABASE; database is a file.');
  }

  protected sqlifyAlterDatabase(statement: AlterDatabase): SqlCommand {
    throw new Error('Sqlite does not support ALTER DATABASE.');
  }

  protected sqlifyDropDatabase(statement: DropDatabase): SqlCommand {
    // sqlite DROP DATABASE 由 Connection 层删除文件处理,sqlifier 抛错
    throw new Error('Sqlite does not support DROP DATABASE; delete the file instead.');
  }

  protected sqlifyCreateSchema(statement: CreateSchema): SqlCommand {
    // sqlite 无 schema,抛错
    throw new Error('Sqlite does not support schemas.');
  }

  protected sqlifyDropSchema(statement: DropSchema): SqlCommand {
    throw new Error('Sqlite does not support schemas.');
  }

  // --------------------------------------------------------------------------
  // CONTROL FLOW (sqlite 无 PL 块)
  // --------------------------------------------------------------------------

  sqlifyContinue(statement: Continue): SqlCommand {
    throw new Error('Sqlite does not support control flow statements.');
  }

  sqlifyBreak(statement: Break): SqlCommand {
    throw new Error('Sqlite does not support control flow statements.');
  }

  sqlifyWhile(statement: While, params?: Parameter[]): SqlCommand {
    throw new Error('Sqlite does not support control flow statements.');
  }

  sqlifyIf(statement: If, params?: Parameter[]): Command {
    throw new Error('Sqlite does not support control flow statements.');
  }

  protected sqlifyBlock(statement: Block, params?: Parameter[]): SqlCommand {
    throw new Error('Sqlite does not support block statements.');
  }

  protected sqlifyDeclare(declare: Declare): SqlCommand {
    throw new Error('Sqlite does not support variable declarations.');
  }

  protected sqlifyTableVariantDeclare(declare: TableVariant<any>): string {
    throw new Error('Sqlite does not support table variables.');
  }

  protected sqlifyAnnotation(statement: Annotation): SqlCommand {
    if (statement.$style === 'LINE') {
      return {
        sql: statement.$text
          .split(/\n|\r\n/g)
          .map((line) => '-- ' + line)
          .join('\n'),
      };
    }
    return {
      sql:
        '/*\n' +
        statement.$text
          .split(/\n|\r\n/g)
          .map((line) => ' * ' + line.replace(/\*\//g, '* /'))
          .join('\n') +
        '\n*/',
    };
  }

  protected sqlifyExecute(exec: Execute): SqlCommand {
    // sqlite 无存储过程,函数调用用 SELECT func()
    return {
      sql: `SELECT * FROM ${this.sqlifyObjectName(exec.$proc.$name)}()`,
    };
  }

  // --------------------------------------------------------------------------
  // SELECT (去 TOP,改 LIMIT/OFFSET)
  // --------------------------------------------------------------------------

  /**
   * 重写以去掉基类 TOP 语法(sqlite 用 LIMIT 表达,见 sqlifyOffsetLimit)。
   * 移植自 pgsql。
   */
  protected internalSqlifySelect(select: any, params?: Parameter[]): string {
    const {
      $with,
      $froms,
      $joins,
      $union,
      $columns,
      $where,
      $sorts,
      $groups,
      $having,
      $distinct,
    } = select;
    let sql = '';
    if ($with) {
      sql += this.sqlifyWith($with, params);
    }
    sql += 'SELECT ';
    if ($distinct) {
      sql += 'DISTINCT ';
    }
    // 不输出 TOP,sqlite 用 LIMIT(见 sqlifyOffsetLimit)
    sql += $columns.map((col: any) => this.sqlifyColumn(col, params)).join(', ');
    if ($froms) {
      sql +=
        ' FROM ' + $froms.map((t: any) => this.sqlifyFrom(t, params)).join(', ');
    }
    if ($joins && $joins.length > 0) {
      sql += ' ' + $joins.map((j: any) => this.sqlifyJoin(j, params)).join(' ');
    }
    if ($where) {
      sql += ' WHERE ' + this.sqlifyCondition($where, params);
    }
    if ($groups && $groups.length) {
      sql +=
        ' GROUP BY ' +
        $groups.map((p: any) => this.sqlifyExpression(p, params)).join(', ');
    }
    if ($having) {
      sql += ' HAVING ' + this.sqlifyCondition($having, params);
    }
    if ($sorts && $sorts.length > 0) {
      sql +=
        ' ORDER BY ' + $sorts.map((s: any) => this.sqlifySort(s, params)).join(', ');
    }
    sql += this.sqlifyOffsetLimit(select, params);
    if ($union) {
      sql += ' ' + this.sqlifyUnion($union, params);
    }
    return sql;
  }

  /**
   * sqlite 分页: LIMIT N OFFSET M,与 pgsql 完全一致。
   * $top(N) → LIMIT N。
   */
  protected sqlifyOffsetLimit(
    select: Select<any>,
    params?: Parameter[]
  ): string {
    let sql = '';
    const top = (select as any).$top;
    const offset = select.$offset;
    const limit = select.$limit;
    if (typeof top === 'number') {
      // TOP N => LIMIT N
      sql += ` LIMIT ${top}`;
    } else if (offset === undefined && limit === undefined) {
      return sql;
    } else if (typeof limit === 'number') {
      sql += ` LIMIT ${limit}`;
      if (typeof offset === 'number') {
        sql += ` OFFSET ${offset}`;
      }
    } else if (typeof offset === 'number') {
      // sqlite 允许仅 OFFSET 无 LIMIT(但需注意性能)
      sql += ` OFFSET ${offset}`;
    }
    return sql;
  }

  // --------------------------------------------------------------------------
  // 批量/合并(? 参数无需重编号)
  // --------------------------------------------------------------------------

  public joinBatchSql(sqls: string[]): string {
    return sqls.join(';\n');
  }

  public mergeCommand(commands: Command[]): Command {
    // 含非 SQL 命令(函数)时单独串行执行(移植自 pgsql)
    if (commands.find((cmd) => typeof cmd === 'function')) {
      return async function (connection): Promise<QueryResult<any, any, any>> {
        const result = {
          rows: null as any,
          rowsAffected: 0,
          rowsets: [] as any[],
        };
        for (const cmd of commands) {
          const { rowsets, rowsAffected } = await connection.run(cmd);
          result.rowsAffected += rowsAffected;
          if (rowsets) {
            result.rowsets.push(...rowsets);
          }
        }
        result.rows = result.rowsets?.[0];
        return result as QueryResult<any, any, any>;
      };
    }
    // sqlite ? 参数:无需重编号,直接拼接 SQL 与 params 即可
    const allParams: Parameter[] = [];
    const parts: string[] = [];
    for (const cmd of commands as SqlCommand[]) {
      parts.push(cmd.sql);
      if (cmd.params && cmd.params.length > 0) {
        allParams.push(...cmd.params);
      }
    }
    return {
      sql: parts.join(';\n'),
      params: allParams,
    };
  }

  /**
   * 将语句列表拼接为以分号分隔的 SQL 字符串(存储过程/函数体内部用)。
   * sqlite 无此需求,保留以对齐接口。
   */
  private sqlifyStatements(statements: any[]): string {
    return statements
      .map((stmt) => this.sqlifyStatement(stmt).sql)
      .join(';\n');
  }

  // 重声明 sqlifyStatement 返回 SqlCommand,便于取 .sql(与 mssql/mysql/pgsql sqlifier 一致)
  declare sqlifyStatement: (statement: any) => SqlCommand;
}
