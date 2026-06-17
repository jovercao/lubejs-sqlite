import {
  Sqlifier,
  SqlOptions,
  DbType,
  Select,
  Parameter,
  Scalar,
  TableVariant,
  Insert,
  SQL,
  SQL_SYMBOLE_TABLE_MEMBER,
  Block,
  CreateIndex,
  AlterFunction,
  CreateFunction,
  AlterProcedure,
  AlterTable,
  CreateProcedure,
  AlterTableAddMember,
  CreateTableMember,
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
  BinaryOperation,
  ColumnDeclareForAdd,
  PrimaryKey,
  UniqueKey,
  ForeignKey,
  CheckConstraint,
  isDbType,
  FunctionParameter,
  Assignment,
  BINARY_OPERATION_OPERATOR,
  Variant,
  PARAMETER_DIRECTION,
  Declare,
  Expression,
  Literal,
  CreateView,
  DropTable,
  DropView,
  CreateSchema,
  DropSchema,
  BuiltIn,
  SqlCommand,
} from 'lubejs/core';
import { MssqlVirtualTranslator } from './virtual-translator';
import { parseRawDbType, sqlifyDbType, sqlifyLiteral } from './types';

export interface SqliteSqlOptions extends SqlOptions {
  // 语句分隔符，不使用 ; 是为了更方便分割多语句字符串。
  separator: string;
  // 数据库文件扩展名
  extname: string;
}

/**
 * 默认编译选项
 */
export const DefaultSqlOptions: SqliteSqlOptions = {
  defaultSchema: 'dbo',
  extname: '.db',

  /**
   * 语句间隔符
   */
  separator: '_#;#_',

  strict: true,
  /**
   * 标识符引用，左
   */
  quotedLeft: '"',
  /**
   * 标识符引用，右
   */
  quotedRight: '"',

  /**
   * 参数前缀
   */
  parameterPrefix: '$',

  /**
   * 变量前缀
   */
  variantPrefix: 'UNSUPPORT',

  /**
   * 集合别名连接字符，默认为 ''
   */
  setsAliasJoinWith: 'AS',

  /**
   * 字段别名连接字符器，默认为 ''
   */
  fieldAliasJoinWith: 'AS',

  /**
   * 输出参数尾词
   */
  parameterOutWord: 'UNSUPPORT',
};

export class SqliteSqlifier extends Sqlifier {
  declare options: SqliteSqlOptions;

  protected sqlifyCreateSchema(statement: CreateSchema): string {
    return `CREATE SCHEMA ${this.quoted(statement.$name)}`;
  }
  protected sqlifyDropSchema(statement: DropSchema): string {
    return `DROP SCHEMA ${this.quoted(statement.$name)}`;
  }
  protected sqlifyDirection(direction: PARAMETER_DIRECTION): string {
    if (direction === 'IN') {
      return '';
    }
    throw new Error(`Sqlite not support output parameter.`);
  }

  readonly virtualTranslator = new MssqlVirtualTranslator(this);

  constructor(options: SqliteSqlOptions | undefined) {
    super(Object.assign({}, DefaultSqlOptions, options));
  }

  protected sqlifyExecuteArgumentList(
    args: (BuiltIn | Expression<Scalar>)[],
    params?: Set<Parameter<Scalar, string>>
  ): string {
    throw new Error(`Sqlite not support procedure.`);
  }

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
      // WARN: 此处可能会产生问题 [table.name] 这种写法将会产生错误解析.
      const [n, schema] = name.split(/(?<!\\)\./g).reverse();
      return {
        name: this.parseQuotedName(n),
        schema: schema && this.parseQuotedName(schema),
        // database: database && this.parseQuotedName(database),
      };
    }
    return name;
  }

  protected sqlifyDropTable(statement: DropTable): string {
    let sql = '';
    const name = this.sqlifyObjectName(statement.$name);
    sql += 'DROP TABLE ';
    if (statement.$behavior === 'DROP_IF_EXISTS') {
      sql += `IF EXISTS `;
    }
    sql += name;
    return sql;
  }

  protected sqlifyDropView(statement: DropView): string {
    let sql = '';
    const name = this.sqlifyObjectName(statement.$name);
    sql += 'DROP VIEW ';
    if (statement.$behavior === 'DROP_IF_EXISTS') {
      sql += 'IF EXISTS ';
    }
    sql += name;
    return sql;
  }

  protected sqlifyCreateDatabase(statement: CreateDatabase): string {
    return `ATTACH DATABASE ${statement.$name}.db as ${this.quoted(
      statement.$name
    )}`;
  }

  protected sqlifyAlterDatabase(statement: AlterDatabase): string {
    throw new Error('not support.');
  }
  protected sqlifyDropDatabase(statement: DropDatabase): string {
    if (statement.$behavior === 'DROP_IF_EXISTS') {
      throw new Error(``);
    }
    return `DETACH DATABASE ${this.sqlifyObjectName(statement.$name)}`;
  }
  protected sqlifyExecute(exec: Execute, params: Parameter[]): string {
    throw new Error(`Sqlite not support procedure.`);
  }

  protected sqlifyBinaryOperation(
    exp: BinaryOperation,
    params?: Parameter[]
  ): string {
    if (exp.$operator === BINARY_OPERATION_OPERATOR.SHL) {
      return `${this.sqlifyExpression(
        exp.$left,
        params
      )} * POWER(2, ${this.sqlifyExpression(exp.$right, params)})`;
    }
    if (exp.$operator === BINARY_OPERATION_OPERATOR.SHR) {
      return `${this.sqlifyExpression(
        exp.$left,
        params
      )} / POWER(2, ${this.sqlifyExpression(exp.$right, params)})`;
    }
    if (exp.$operator === BINARY_OPERATION_OPERATOR.CONCAT) {
      return `${this.sqlifyExpression(
        exp.$left,
        params
      )} + ${this.sqlifyExpression(exp.$right, params)}`;
    }
    return super.sqlifyBinaryOperation(exp, params);
  }

  sqlifyContinue(statement: Continue): string {
    throw new Error(`Sqlite not support program.`);
  }
  sqlifyBreak(statement: Break): string {
    throw new Error(`Sqlite not support program.`);
  }
  sqlifyWhile(statement: While, params?: Parameter[]): string {
    throw new Error(`Sqlite not support program.`);
  }
  sqlifyIf(statement: If, params?: Parameter[]): string {
    throw new Error(`Sqlite not support program.`);
  }

  public joinBatchSql(...sqls: string[]): string {
    return sqls.join(';\n');
  }

  protected sqlifyAnnotation(statement: Annotation): string {
    if (statement.$style === 'LINE') {
      return statement.$text
        .split(/\n|\r\n/g)
        .map((line) => '-- ' + line)
        .join('\n');
    }
    return (
      '/**\n' +
      statement.$text
        .split(/\n|\r\n/g)
        .map((line) => ' * ' + line.replace(/\*\//g, '* /'))
        .join('\n') +
      '\n */'
    );
  }

  public sqlifyLiteral(literal: Scalar | Raw, dbType?: DbType): string {
    if (Raw.isRaw(literal)) {
      return literal.$sql;
    }
    return sqlifyLiteral(literal, dbType);
  }

  protected sqlifyDropSequence(statement: DropSequence): string {
    let sql = '';
    const name = this.sqlifyObjectName(statement.$name);
    if (statement.$behavior === 'DROP_IF_EXISTS') {
      sql += `IF (OBJECT_ID(${this.sqlifyLiteral(name)}) IS NOT NULL) `;
    }
    sql += `DROP SEQUENCE ${name}`;
    return sql;
  }

  protected sqlifyCreateSequence(statement: CreateSequence): string {
    this.assertAst(
      statement.$dbType,
      'Sequence dbType not found, pls use `.as(dbType)` to set it.'
    );
    const sequenceName = this.sqlifyObjectName(statement.$name);
    let sql = '';
    sql += `CREATE SEQUENCE `;
    if (statement.$behavior === 'CREATE_IF_NOT_EXISTS') {
      sql += 'IF NOT EXISTS ';
    }
    sql += `${sequenceName} AS ${this.sqlifyType(
      statement.$dbType
    )} START WITH ${this.sqlifyLiteral(
      statement.$startValue.$value
    )} INCREMENT BY ${this.sqlifyLiteral(statement.$increment.$value)}`;
    return sql;
  }

  protected sqlifyProcedureParameter(param: ProcedureParameter): string {
    throw new Error(`Sqlite not support procedure.`);
  }

  protected sqlifyProcedureParameters(params?: ProcedureParameter[]): string {
    throw new Error(`Sqlite not support procedure.`);
  }

  protected sqlifyFunctionParameter(param: FunctionParameter): string {
    throw new Error(`Sqlite not support function.`);
  }

  protected sqlifyFunctionParameters(params?: FunctionParameter[]): string {
    throw new Error(`Sqlite not support function.`);
  }

  protected sqlifyBlock(statement: Block, params?: Parameter[]): string {
    throw new Error(`Sqlite not support program.`);
  }

  protected sqlifyDeclare(declare: Declare): string {
    throw new Error(`Sqlite not support program.`);
  }

  protected sqlifyDropIndex(index: DropIndex): string {
    return `DROP INDEX ${this.sqlifyObjectName(index.$table)}.${this.quoted(
      index.$name
    )}`;
  }

  protected sqlifyCreateIndex(statement: CreateIndex): string {
    let sql = 'CREATE ';
    if (statement.$unique) {
      sql += 'UNIQUE ';
    }
    if (statement.$clustered) {
      sql += 'CLUSTERED ';
    }
    this.assertAst(statement.$name, `Index name not found.`);
    this.assertAst(statement.$table, `Index on table not found.`);
    this.assertAst(statement.$columns, `Index columns not found.`);
    sql += `INDEX ${this.sqlifyObjectName(
      statement.$name
    )} ON ${this.sqlifyObjectName(statement.$table)}(${statement.$columns
      .map((col) => `${this.quoted(col.name)} ${col.sort}`)
      .join(', ')})`;
    return sql;
  }

  protected sqlifyDropFunction(statement: DropFunction): string {
    throw new Error(`Sqlite not support function.`);
  }

  protected sqlifyAlterFunction(statement: AlterFunction): string {
    throw new Error(`Sqlite not support function.`);
  }

  protected sqlifyAssignment(
    assign: Assignment,
    params?: Set<Parameter<Scalar, string>>
  ): string {
    throw new Error(`Sqlite not support function.`);
  }

  protected sqlifyCreateFunction(statement: CreateFunction): string {
    throw new Error(`Sqlite not support function.`);
  }

  protected sqlifyDropProcedure(statement: DropProcedure): string {
    throw new Error(`Sqlite not support procedure.`);
  }

  protected sqlifyAlterProcedure(statement: AlterProcedure): string {
    throw new Error(`Sqlite not support procedure.`);
  }

  protected sqlifyCreateView(statement: CreateView<any, string>): string {
    this.assertAst(
      statement.$body,
      'CreateView statement has no statements body.'
    );
    const viewName = this.sqlifyObjectName(statement.$name);
    let sql = '';
    if (statement.$behavior === 'CREATE_IF_NOT_EXISTS') {
      sql += `IF (OBJECT_ID(${this.sqlifyLiteral(viewName)}) IS NULL)\n`;
    }
    //  else if (statement.$behavior === 'CREATE_OR_REPLACE') {
    //   sql += `IF (OBJECT_ID(${this.sqlifyLiteral(
    //     viewName
    //   )}) is not null) DROP VIEW ${this.quoted(viewName)}\n`;
    // }
    sql += `CREATE VIEW ${viewName} AS ${this.sqlifySelect(statement.$body)}`;
    return sql;
  }

  protected sqlifyCreateProcedure(statement: CreateProcedure): string {
    throw new Error(`Sqlite not support procedure.`);
  }

  protected sqlifyAlterTable(statement: AlterTable<string>): string {
    let sql = `ALTER TABLE ${this.sqlifyObjectName(statement.$name)}`;
    if (statement.$adds) {
      sql += ' ADD ';
      sql += statement.$adds
        .map((member) => this.sqlifyTableMember(member))
        .join(',\n  ');
    }
    if (statement.$drop) {
      sql += ' DROP ';
      if (statement.$drop.$kind === SQL_SYMBOLE_TABLE_MEMBER.COLUMN) {
        sql += ` COLUMN ${this.quoted(statement.$drop.$name)}`;
      } else {
        sql += ` CONSTRAINT ${this.quoted(statement.$drop.$name)}`;
      }
    }
    if (statement.$alterColumn) {
      sql += ` ALTER COLUMN ${this.quoted(
        statement.$alterColumn.$name
      )} ${this.sqlifyType(statement.$alterColumn.$dbType)} ${
        statement.$alterColumn.$nullable ? 'NULL' : 'NOT NULL'
      }`; // + this.sqlifyTableMember(statement.$alterColumn)
    }
    return sql;
  }

  private sqlifyTableMember(
    member: ColumnDeclareForAlter | AlterTableAddMember | CreateTableMember
  ) {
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
      let sql = `${this.quoted(member.$name)} ${this.sqlifyType(
        member.$dbType
      )}`;
      if (member.$nullable !== undefined) {
        sql += member.$nullable ? ' NULL' : ' NOT NULL';
      }
      if (member.$identity) {
        sql += ` IDENTITY(${member.$identity.startValue}, ${member.$identity.increment})`;
      }
      if (member.$primaryKey) {
        sql += ' PRIMARY KEY';
        if (member.$primaryKey.nonclustered) {
          sql += ' NONCLUSTERED';
        }
      }
      if (member.$calculate) {
        sql += ` AS (${this.sqlifyExpression(member.$calculate)})`;
      }
      if (member.$default) {
        sql += ` DEFAULT (${this.sqlifyExpression(member.$default)})`;
      }
      if (member.$check) {
        sql += ` CHECK(${this.sqlifyCondition(member.$check)})`;
      }
      return sql;
    }
    if (PrimaryKey.isPrimaryKey(member)) {
      this.assertAst(member.$columns, 'Primary key columns not found.');
      return (
        (member.$name ? `CONSTRAINT ${this.quoted(member.$name)} ` : '') +
        ` PRIMARY KEY(${member.$columns.map(
          (col) => `${this.quoted(col.name)} ${col.sort}`
        )})`
      );
    }

    if (UniqueKey.isUniqueKey(member)) {
      this.assertAst(member.$columns, 'Unique key columns not found.');
      return (
        (member.$name ? `CONSTRAINT ${this.quoted(member.$name)} ` : '') +
        `UNIQUE(${member.$columns.map(
          (col) => `${this.quoted(col.name)} ${col.sort}`
        )})`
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
        `FOREIGN KEY(${member.$columns.map((col) =>
          this.quoted(col)
        )}) REFERENCES ${this.sqlifyObjectName(
          member.$referenceTable
        )}(${member.$referenceColumns
          .map((col) => this.quoted(col))
          .join(', ')})`
      );
    }

    if (CheckConstraint.isCheckConstraint(member)) {
      return (
        (member.$name ? `CONSTRAINT ${this.quoted(member.$name)} ` : '') +
        `CHECK (${this.sqlifyCondition(member.$sql)})`
      );
    }
  }

  sqlifyCreateTable(statement: CreateTable): string {
    this.assertAst(statement.$body, 'CreateTable statement name not found.');
    const tableName = this.sqlifyObjectName(statement.$name);
    let sql = '';
    if (statement.$behavior === 'CREATE_IF_NOT_EXISTS') {
      sql += `IF (OBJECT_ID(${this.sqlifyLiteral(tableName)}) IS NULL)\n`;
    }
    //  else if (statement.$behavior === 'CREATE_OR_REPLACE') {
    //   sql += `IF (OBJECT_ID(${this.sqlifyLiteral(
    //     tableName
    //   )}) is not null) DROP TABLE ${this.quoted(tableName)}\n`;
    // }
    sql += `CREATE TABLE ${tableName} (`;
    sql += statement.$body
      .map((member) => this.sqlifyTableMember(member))
      .join(',\n  ');
    sql += ')';
    return sql;
  }

  protected sqlifyInsert(insert: Insert): SqlCommand {
    const cmd = super.sqlifyInsert(insert);
    if (!insert.$identityInsert) {
      return cmd;
    }

    return {
      sql: `SET IDENTITY_INSERT ${this.sqlifyObjectName(insert.$table.$name)} ON
${sql}
SET IDENTITY_INSERT ${this.sqlifyObjectName(insert.$table.$name)} OFF
`
    };
  }

  protected sqlifyTableVariantDeclare(declare: TableVariant<any>): string {
    throw new Error(`Sqlite not support table variant.`);
  }

  sqlifyVariant(variant: Variant<any, string>): string {
    throw new Error(`Sqlite not support variant.`);
  }

  sqlifyType(type: DbType | Raw): string {
    if (Raw.isRaw(type)) {
      return type.$sql;
    }
    return sqlifyDbType(type);
  }

  parseRawType(type: string): DbType {
    return parseRawDbType(type);
  }

  protected sqlifyOffsetLimit(
    select: Select<any>,
    params?: Parameter[]
  ): string {
    let sql = '';
    if (select.$offset === undefined && select.$limit === undefined) return sql;
    if (!select.$sorts) {
      // select.orderBy(SQL.literal(1).asc());
      sql += ' ORDER BY 1';
    }
    sql += ` OFFSET ${select.$offset || 0} ROWS`;
    if (typeof select.$limit === 'number') {
      sql += ` FETCH NEXT ${select.$limit} ROWS ONLY`;
    }
    return sql;
  }
  // compileColumn(col, params) {
  //   return `${this.quoted(col.name)} = ${this.compileExpression(col.$expr, params, col)}`
  // }
}
