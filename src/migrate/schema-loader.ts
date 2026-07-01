import {
  CheckConstraintSchema,
  ColumnSchema,
  DatabaseSchema,
  ForeignKeySchema,
  FunctionSchema,
  IndexSchema,
  KeyColumnSchema,
  LUBE_MIGRATE_TABLE_NAME,
  ObjectName,
  PrimaryKeySchema,
  ProcedureSchema,
  SchemaLoader,
  SequenceSchema,
  TableSchema,
  ViewSchema,
  SQL,
} from 'lubejs';
import { SqliteConnection } from '../core/connection';
import { sqlifyLiteral } from '../core/types';
import { normalizeDefault, normalizeSqliteColumnType } from './util';

type DatabaseObject = {
  name: string;
  schema?: string;
  comment?: string;
};

/**
 * SQLite schema 反射加载器。
 *
 * 与 pgsql/mysql schema-loader 的差异:
 * - sqlite 无真正的 schema 概念,getSchemaNames 返回 ['main']。
 * - sqlite 无单独数据库概念,库即文件,getDatabaseNames 通过 PRAGMA database_list 返回
 *   attached 库名。
 * - 反射使用 sqlite_master(表/索引定义) + PRAGMA 语句(table_info/foreign_key_list/index_list)
 *   而非系统视图,PRAGMA 语句用字符串拼接表名(不能用 ? 参数化)。
 * - identity 列推断:INTEGER PRIMARY KEY 列 + sqlite_sequence 表存在该表记录 → isIdentity=true。
 * - 索引只取 origin='c'(CREATE INDEX 显式创建,跳过 u=UNIQUE 约束、pk=主键自动索引)。
 * - 外键无显式命名,按 id 分组后生成稳定名称 FK_{table}_{id}。
 * - isCascade 通过 JS 判断 on_delete='CASCADE',不把条件塞进 SELECT。
 * - comment 字段(sqlite 无原生注释)全部返回 undefined。
 * - 视图/函数/存储过程/序列/check 约束当前返回 []。
 */
export class SqliteSchemaLoader extends SchemaLoader {
  constructor(connection: SqliteConnection) {
    super(connection);
  }

  // -------------------- 表 --------------------

  private async _getTables(
    database: string,
    schema?: string,
    name?: string
  ): Promise<DatabaseObject[]> {
    // sqlite_master: type='table' 且排除 sqlite_ 前缀表、_cf_ 前缀表、迁移表。
    // 用 sqlifyLiteral 内联常量值,不依赖位置参数数组(core internalQuery 对数组参数按
    // Object.entries 当命名参数处理,与 sqlite ? 位置占位符语义不符;且 LUBE_MIGRATE_TABLE_NAME
    // 与 table name 均为安全常量,内联与 PRAGMA 字符串拼接风格一致)。
    const excludeMigrate = sqlifyLiteral(LUBE_MIGRATE_TABLE_NAME);
    let sql = `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> ${excludeMigrate}`;
    if (name) {
      // sqlite 无 schema 概念,name 直接匹配表名
      sql += ` AND name = ${sqlifyLiteral(name)}`;
    }
    sql += ' ORDER BY name';
    const { rows } = await this.connection.query(sql);
    return (rows as any[]).map((r) => ({
      name: r.name,
      // sqlite 无 schema,返回 undefined 对齐 mysql/pgsql(实体 generateSchema 不含 schema)
      schema: undefined,
      comment: undefined,
    }));
  }

  private async _fillTables(
    tables: Partial<TableSchema>[]
  ): Promise<TableSchema[]> {
    for (const table of tables) {
      // sqlite 无 schema,传 undefined
      table.columns = await this._getColumns(undefined, table.name!);
      table.primaryKey = await this._getPrimaryKey(undefined, table.name!);
      table.indexes = await this._getIndexes(undefined, table.name!);
      table.constraints = [];
      table.foreignKeys = await this._getForeignKeys(
        undefined,
        table.name!
      );
      // 实体 generateSchema 产出的表不含 schema 字段(库名由顶层 DatabaseSchema 承载),
      // 删除以与 source 对齐,避免 schema 比对产生虚假差异(对齐 pgsql/mysql)。
      delete (table as any).schema;
    }
    return tables as TableSchema[];
  }

  async getTableNames(
    database: string,
    schema?: string
  ): Promise<ObjectName[]> {
    return await this._getTables(database, schema);
  }

  async getTables(database: string, schema?: string): Promise<TableSchema[]> {
    return await this._fillTables(await this._getTables(database, schema));
  }

  async getTable(
    database: string,
    schema: string,
    name: string
  ): Promise<TableSchema> {
    const tables = await this._getTables(database, schema, name);
    if (tables.length === 0) throw new Error(`Table ${name} not found.`);
    return (await this._fillTables(tables))[0];
  }

  // -------------------- 列 --------------------

  private async _getColumns(
    schema: string | undefined,
    tableName: string,
    name?: string
  ): Promise<ColumnSchema[]> {
    // PRAGMA table_info("table"): cid/name/type/notnull/dflt_value/pk。
    const { rows } = await this.connection.query(
      `PRAGMA table_info(${this._quoted(tableName)})`
    );

    // 推断 identity: 查 sqlite_sequence 表是否存在该表记录。
    let hasAutoInc = false;
    try {
      // sqlite_sequence 系统表: name=表名, seq=当前自增值
      const t = SQL.table('sqlite_sequence');
      const seqRow = await this.connection.queryScalar(
        SQL.select(t.seq)
          .from(t)
          .where(t.name.eq(tableName))
      );
      hasAutoInc = seqRow !== undefined && seqRow !== null;
    } catch {
      // sqlite_sequence 表不存在(从未创建过自增列),hasAutoInc 保持 false
    }

    const columns: ColumnSchema[] = [];
    for (const row of rows as any[]) {
      // 跳过非目标列(若指定 name)
      if (name && row.name !== name) continue;

      const isPk = row.pk > 0;
      // INTEGER PRIMARY KEY + sqlite_sequence 存在该表记录 → identity
      const isIdentity =
        hasAutoInc && isPk && /integer/i.test(row.type || '');

      const column: ColumnSchema = {
        name: row.name,
        type: normalizeSqliteColumnType(row),
        isNullable: row.notnull === 0,
        isIdentity,
        // identity 起始/步长: sqlite 无元数据,默认 1/1 对齐 mysql/pgsql
        ...(isIdentity
          ? { identityStartValue: 1, identityIncrement: 1 }
          : {}),
        isCalculate: false,
        calculateExpression: undefined,
        // sqlite 无原生行标记列,返回 null 让比较器跳过
        isRowflag: null as any,
        // identity 列无默认值(自增),非 identity 列剥离默认值外层括号/引号
        defaultValue: isIdentity
          ? undefined
          : normalizeDefault(row.dflt_value),
        comment: undefined,
      };
      columns.push(column);
    }
    return columns;
  }

  async getColumns(
    database: string,
    schema: string,
    table: string
  ): Promise<ColumnSchema[]> {
    const tbs = await this._getTables(database, schema, table);
    if (tbs.length === 0) throw new Error(`Table ${table} not found.`);
    return await this._getColumns(tbs[0].schema, tbs[0].name);
  }

  async getColumn(
    database: string,
    schema: string,
    table: string,
    column: string
  ): Promise<ColumnSchema> {
    const tbs = await this._getTables(database, schema, table);
    if (tbs.length === 0) throw new Error(`Table ${table} not found.`);
    const result = (await this._getColumns(tbs[0].schema, tbs[0].name, column))[0];
    if (!result) throw new Error(`Column ${column} not found.`);
    return result;
  }

  // -------------------- 主键 --------------------

  private async _getPrimaryKey(
    schema: string | undefined,
    tableName: string
  ): Promise<PrimaryKeySchema> {
    // PRAGMA table_info: pk > 0 即主键列,pk 值为顺序(1 开始)。
    const { rows } = await this.connection.query(
      `PRAGMA table_info(${this._quoted(tableName)})`
    );
    const pkRows = (rows as any[]).filter((r) => r.pk > 0).sort((a, b) => a.pk - b.pk);
    if (pkRows.length === 0) return undefined as any;

    const pk: PrimaryKeySchema = {
      name: 'PRIMARY', // sqlite 主键约束无显式命名,恒为 PRIMARY
      // sqlite 无聚集索引概念,对齐 mysql 取 false
      isNonclustered: false,
      columns: pkRows.map((r): KeyColumnSchema => ({
        name: r.name,
        // sqlite 主键索引统一 ASC
        isAscending: true,
      })),
    };
    return pk;
  }

  async getPrimaryKey(
    database: string,
    schema: string,
    table: string
  ): Promise<PrimaryKeySchema> {
    const tbs = await this._getTables(database, schema, table);
    if (tbs.length === 0) throw new Error(`Table ${table} not found.`);
    return this._getPrimaryKey(tbs[0].schema, tbs[0].name!);
  }

  // -------------------- 索引 --------------------

  private async _getIndexes(
    schema: string | undefined,
    tableName: string,
    name?: string
  ): Promise<IndexSchema[]> {
    // PRAGMA index_list("table"): seq/name/unique/origin/partial。
    const { rows: idxRows } = await this.connection.query(
      `PRAGMA index_list(${this._quoted(tableName)})`
    );

    const indexes: IndexSchema[] = [];
    for (const idx of idxRows as any[]) {
      // origin: c=CREATE INDEX 显式创建, u=UNIQUE 约束, pk=主键自动索引。
      // 只取 origin='c' 显式索引,避免与主键/唯一约束重复。
      if (idx.origin !== 'c') continue;
      // 若指定索引名,跳过非目标索引
      if (name && idx.name !== name) continue;

      // PRAGMA index_info("idx"): seqno/cid/name。
      const { rows: colRows } = await this.connection.query(
        `PRAGMA index_info(${this._quoted(idx.name)})`
      );

      indexes.push({
        name: idx.name,
        isUnique: idx.unique === 1,
        isClustered: false,
        comment: undefined,
        columns: (colRows as any[]).sort((a, b) => a.seqno - b.seqno).map((c): KeyColumnSchema => ({
          name: c.name,
          // sqlite 索引统一 ASC
          isAscending: true,
        })),
      } as IndexSchema);
    }
    return indexes;
  }

  async getIndexes(
    database: string,
    schema: string,
    table: string
  ): Promise<IndexSchema[]> {
    const tbs = await this._getTables(database, schema, table);
    if (tbs.length === 0) throw new Error(`Table ${table} not found.`);
    return await this._getIndexes(tbs[0].schema, tbs[0].name!);
  }

  async getIndex(
    database: string,
    schema: string,
    table: string,
    index: string
  ): Promise<IndexSchema> {
    const tbs = await this._getTables(database, schema, table);
    if (tbs.length === 0) throw new Error(`Table ${table} not found.`);
    const result = (await this._getIndexes(tbs[0].schema, tbs[0].name!, index))[0];
    if (!result) throw new Error(`Index ${index} not found.`);
    return result;
  }

  // -------------------- 外键 --------------------

  private async _getForeignKeys(
    schema: string | undefined,
    table: string,
    refSchema?: string,
    refTable?: string,
    name?: string
  ): Promise<ForeignKeySchema[]> {
    // PRAGMA foreign_key_list("table"): id/seq/table/from/to/on_update/on_delete/match。
    const { rows } = await this.connection.query(
      `PRAGMA foreign_key_list(${this._quoted(table)})`
    );

    // 按 id 分组:同一 id 为同一 FK 的多列。
    const groups = new Map<number, any[]>();
    for (const row of rows as any[]) {
      if (!groups.has(row.id)) groups.set(row.id, []);
      groups.get(row.id)!.push(row);
    }

    // 从 sqlite_master DDL 提取 FK 真名(PRAGMA foreign_key_list 不返回 FK 名)。
    // sqlifier 建表内联:CONSTRAINT "name" FOREIGN KEY("col") REFERENCES "refTable"("refCol")
    const ddlFkNames = await this._getFkNamesFromDdl(table);

    const result: ForeignKeySchema[] = [];
    for (const [id, items] of groups.entries()) {
      const head = items[0];
      // 若指定引用表,跳过非目标引用
      if (refTable && head.table !== refTable) continue;

      // 按 seq 排序多列
      const sortedItems = items.sort((a, b) => a.seq - b.seq);
      const fromCols = sortedItems.map((r) => r.from);
      const refCols = sortedItems.map((r) => r.to);

      // 匹配 DDL FK 名:from列+ref表+ref列 全匹配才用真名,否则回退合成名
      const ddlMatch = ddlFkNames.find(
        (f) =>
          f.refTable === head.table &&
          f.columns.length === fromCols.length &&
          f.columns.every((c, i) => c === fromCols[i]) &&
          f.refColumns.length === refCols.length &&
          f.refColumns.every((c, i) => c === refCols[i])
      );
      const fkName = ddlMatch ? ddlMatch.name : `FK_${table}_${id}`;
      // 若指定 FK 名,跳过非目标 FK
      if (name && fkName !== name) continue;

      result.push({
        name: fkName,
        // sqlite 无 schema,referenceSchema 返回 undefined
        referenceSchema: undefined,
        referenceTable: head.table,
        // JS 判断 isCascade(on_delete='CASCADE'),不把条件塞进 SELECT
        isCascade: head.on_delete === 'CASCADE',
        columns: fromCols,
        referenceColumns: refCols,
      } as ForeignKeySchema);
    }
    return result;
  }

  /**
   * 从 sqlite_master 建表 DDL 提取外键约束名。
   * PRAGMA foreign_key_list 不返回 FK 名,需解析 DDL。
   * 匹配格式:CONSTRAINT "name" FOREIGN KEY("col1","col2") REFERENCES "refTable"("refCol1","refCol2")
   * 兼容无引号标识符(sqlite 允许)。
   */
  private async _getFkNamesFromDdl(
    table: string
  ): Promise<
    { name: string; columns: string[]; refTable: string; refColumns: string[] }[]
  > {
    const tableLiteral = sqlifyLiteral(table);
    const { rows } = await this.connection.query(
      `SELECT sql FROM sqlite_master WHERE type='table' AND name = ${tableLiteral}`
    );
    if (!rows || rows.length === 0) return [];
    const ddl: string = rows[0].sql || '';
    if (!ddl) return [];

    const result: {
      name: string;
      columns: string[];
      refTable: string;
      refColumns: string[];
    }[] = [];
    // 正则:CONSTRAINT "name" FOREIGN KEY("col1", "col2") REFERENCES "refTable"("refCol1", "refCol2")
    // 标识符可能带双引号也可能不带,兼容两种。[^)] 匹配换行,兼容多列换行排列。
    const re =
      /CONSTRAINT\s+"?(\w+)"?\s+FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+"?(\w+)"?\s*\(([^)]+)\)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(ddl)) !== null) {
      const fkName = m[1];
      const columns = m[2]
        .split(',')
        .map((s) => s.trim().replace(/^"|"$/g, ''));
      const refTable = m[3].replace(/^"|"$/g, '');
      const refColumns = m[4]
        .split(',')
        .map((s) => s.trim().replace(/^"|"$/g, ''));
      result.push({ name: fkName, columns, refTable, refColumns });
    }
    return result;
  }

  async getForeignKeys(
    database: string,
    schema: string,
    table: string
  ): Promise<ForeignKeySchema[]> {
    const tbs = await this._getTables(database, schema, table);
    if (tbs.length === 0) throw new Error(`Table ${table} not found.`);
    return await this._getForeignKeys(tbs[0].schema, tbs[0].name!);
  }

  async getForeignKey(
    database: string,
    schema: string,
    table: string,
    fk: string
  ): Promise<ForeignKeySchema> {
    const tbs = await this._getTables(database, schema, table);
    if (tbs.length === 0) throw new Error(`Table ${table} not found.`);
    const result = (
      await this._getForeignKeys(tbs[0].schema, tbs[0].name!, undefined, undefined, fk)
    )[0];
    if (!result) throw new Error(`ForeignKey ${fk} not found.`);
    return result;
  }

  async getReferenceKeys(
    database: string,
    schema: string,
    table: string
  ): Promise<ForeignKeySchema[]> {
    // 引用本表作为父表的所有 FK:遍历所有表,对每表调 _getForeignKeys,过滤引用本表的。
    // sqlite 无系统视图可直接反查,需遍历所有表。
    const allTables = await this._getTables(database, schema);
    const result: ForeignKeySchema[] = [];
    for (const t of allTables) {
      const fks = await this._getForeignKeys(undefined, t.name, undefined, table);
      result.push(...fks);
    }
    return result;
  }

  // -------------------- check 约束 --------------------

  async getCheckConstraints(
    _database: string,
    _schema: string,
    _table: string
  ): Promise<CheckConstraintSchema[]> {
    // sqlite 支持 CHECK 约束,但实体 generateSchema 产 constraints:[],返回 []
    // 避免虚假差异。
    return [];
  }

  async getCheckConstraint(
    _database: string,
    _schema: string,
    _table: string,
    constraint: string
  ): Promise<CheckConstraintSchema> {
    throw new Error(`Sqlite check constraint ${constraint} not implemented.`);
  }

  // -------------------- schema / database --------------------

  async getSchemaNames(_database: string): Promise<string[]> {
    // sqlite 无真正的 schema 概念,返回 ['main'] 对齐 spec 要求。
    return ['main'];
  }

  async getDatabaseNames(): Promise<string[]> {
    // PRAGMA database_list: seq/name/file。
    const { rows } = await this.connection.query(`PRAGMA database_list`);
    return (rows as any[]).map((r) => r.name);
  }

  async getDatabaseSchema(name: string): Promise<DatabaseSchema> {
    // sqlite 无数据库元数据视图,直接构造 DatabaseSchema。
    const tables = await this.getTables(name);
    const views = await this.getViews(name);
    const procedures = await this.getProcedures(name);
    const functions = await this.getFunctions(name);
    const sequences = await this.getSequences(name);
    const schemas = await this.getSchemaNames(name);

    return {
      name,
      tables,
      views,
      procedures,
      functions,
      sequences,
      schemas,
    } as DatabaseSchema;
  }

  // -------------------- 视图 / 函数 / 存储过程 / 序列 --------------------

  async getViewNames(
    _database: string,
    _schema?: string
  ): Promise<ObjectName[]> {
    return [];
  }

  async getViews(_database: string, _schema?: string): Promise<ViewSchema[]> {
    // sqlite 视图在 sqlite_master(type='view'),但实体 generateSchema 产 views:[],返回 []
    // 避免虚假差异。
    return [];
  }

  async getView(
    _database: string,
    _schema: string,
    _name: string
  ): Promise<ViewSchema> {
    throw new Error(`Sqlite view not implemented.`);
  }

  async getFunctionNames(
    _database: string,
    _schema?: string
  ): Promise<ObjectName[]> {
    return [];
  }

  async getFunctions(
    _database: string,
    _schema?: string
  ): Promise<FunctionSchema[]> {
    return [];
  }

  async getFunctionSchema(
    _database: string,
    _schema: string,
    fn: string
  ): Promise<FunctionSchema> {
    throw new Error(`Sqlite function ${fn} not implemented.`);
  }

  async getProcedureNames(
    _database: string,
    _schema?: string
  ): Promise<ObjectName[]> {
    return [];
  }

  async getProcedures(
    _database: string,
    _schema?: string
  ): Promise<ProcedureSchema[]> {
    return [];
  }

  async getProcedure(
    _database: string,
    _schema: string,
    proc: string
  ): Promise<ProcedureSchema> {
    throw new Error(`Sqlite procedure ${proc} not implemented.`);
  }

  async getSequences(
    _database: string,
    _schema?: string
  ): Promise<SequenceSchema[]> {
    // sqlite 无独立序列对象,自增通过 INTEGER PRIMARY KEY + sqlite_sequence 实现,
    // 实体 generateSchema 产 sequences:[],返回 [] 避免虚假差异。
    return [];
  }

  async getSequence(
    _database: string,
    _schema: string,
    name: string
  ): Promise<SequenceSchema> {
    throw new Error(`Sqlite sequence ${name} not implemented.`);
  }

  // -------------------- 工具方法 --------------------

  /**
   * 用双引号包裹标识符(sqlite 标准引用符)。
   */
  private _quoted(name: string): string {
    return `"${name.replace(/"/g, '""')}"`;
  }
}
