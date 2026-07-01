import {
  MigrateBuilder,
  SQL,
  XObjectName,
  DbType,
  ExecutableStatement,
  AlterTableBuilder,
  ColumnDeclareForAlter,
  DbProvider,
  Sqlifier,
  XExpression,
  Scalar,
} from 'lubejs';

/**
 * SQLite 迁移构建器。
 *
 * 与 mssql/mysql/pgsql 的对齐点(列属性收敛方案,2026-06-29):
 * - core MigrateBuilder 基类提供 createTable/dropTable/alterTable(含 addColumn/dropColumn),
 *   方言仅重写 `alterColumn`。
 * - identity 四态:core `ColumnDeclareForAlter.$identityAction: 'add'|'reseed'|'drop'|undefined`
 *   + `$identitySeed: { startValue, increment }`。
 * - rowflag:应用层维护,DB 层无 DDL(alterColumn 不为其发额外语句)。
 *
 * sqlite 方言限制(与 spec §8 偏离 A):
 * - identity add: 抛错(需建表时声明 AUTOINCREMENT)
 * - identity reseed: UPDATE sqlite_sequence SET seq = N WHERE name = 'table'
 * - identity drop: 抛错(对齐 add;sqlite 删 AUTOINCREMENT 需表重建,不支持自动)
 * - 列类型/nullability/default 变更: 警告+跳过,不中断 migrate 流程(不自动 12 步)
 */
export class SqliteMigrateBuilder extends MigrateBuilder {
  constructor(provider: DbProvider) {
    super();
    this.sqlifier = provider.sqlifier;
  }

  private readonly sqlifier: Sqlifier;

  /**
   * 判断列变更是否需要表重建(sqlite 不支持在线修改类型/nullability/default)
   */
  private _needsTableRebuild(column: ColumnDeclareForAlter): boolean {
    return (
      (column as any).$dbType !== undefined ||
      (column as any).$nullable !== undefined ||
      (column as any).$default !== undefined
    );
  }

  /**
   * 修改列属性(统一入口)。接收 buildColumn 工厂构造的完整目标列声明,
   * 按 sqlite 限制处理:
   * - identity add: 抛错(sqlite 不支持后加 AUTOINCREMENT,必须建表期声明)
   * - identity drop: 抛错(对齐 add;sqlite 删 AUTOINCREMENT 需表重建,不支持自动)
   * - identity reseed: UPDATE sqlite_sequence
   * - 类型/nullability/default 变更: 警告+跳过(不中断 migrate 流程,不自动 12 步)
   * - comment: sqlite 不支持原生 COMMENT,无操作
   */
  alterColumn(
    table: XObjectName,
    buildColumn: (
      column: (name: string, type: DbType) => ColumnDeclareForAlter
    ) => ColumnDeclareForAlter
  ): ExecutableStatement | ExecutableStatement[] {
    const col = buildColumn(AlterTableBuilder.alter.column);
    const name = col.$name;
    const stmts: ExecutableStatement[] = [];
    const t = this.sqlifier.sqlifyObjectName(table);
    const q = this.sqlifier.quoted(name);

    // identity 四态
    if (col.$identityAction === 'add') {
      // sqlite 不支持后加 AUTOINCREMENT(必须在建表期声明)
      throw new Error(
        `ALTER TABLE ADD IDENTITY not supported in sqlite (table: ${t}). ` +
        `sqlite AUTOINCREMENT 必须在建表期声明,请重建表。`
      );
    } else if (col.$identityAction === 'reseed') {
      // 调整种子: UPDATE sqlite_sequence
      const seed = col.$identitySeed?.startValue ?? 1;
      // 去掉表名两端的引号
      const rawTableName = t.replace(/^["`[]|["`\]]$/g, '');
      stmts.push(SQL.raw(
        `UPDATE sqlite_sequence SET seq = ${seed} WHERE name = ${this.sqlifier.sqlifyLiteral(rawTableName)}`
      ));
      return stmts;
    } else if (col.$identityAction === 'drop') {
      // sqlite 删 AUTOINCREMENT 需表重建(AUTOINCREMENT 必须建表期声明),不支持自动,
      // 对齐 add 抛错语义,不静默跳过。
      throw new Error(
        `ALTER TABLE DROP IDENTITY not supported in sqlite (table: ${t}). ` +
        `sqlite AUTOINCREMENT 必须在建表期声明,删除需重建表,请手动处理。`
      );
    }
    // undefined: 不发 identity 语句(保持原 identity 状态)

    // 列属性变更: 类型/nullability/default 需表重建,sqlite 不自动执行 12 步
    // (migrate-builder 不持有 connection 无法读现有 schema),降级为警告 + 跳过,
    // 不中断 migrate 流程。与 identity add/drop 抛错不同:类型变更频率低、可手动重建,
    // 故采警告策略;identity add/drop 因 sqlite 完全无法在线表达,必须抛错。
    if (this._needsTableRebuild(col)) {
      console.warn(
        `[lubejs-sqlite] ALTER COLUMN ${q} on ${t} 跳过: sqlite 不支持在线修改列类型/nullability/默认值,需手动重建表 (12 步流程),已忽略。`
      );
      return stmts;
    }

    // comment: sqlite 不支持原生 COMMENT,无操作

    // 计算列: sqlite 不支持计算列,无操作

    // 无变更不发
    return stmts;
  }

  // -------------------- 重命名 --------------------

  renameTable(name: XObjectName, newName: string): ExecutableStatement {
    return SQL.raw(
      `ALTER TABLE ${this.sqlifier.sqlifyObjectName(
        name
      )} RENAME TO ${this.sqlifier.quoted(newName)}`
    );
  }

  renameColumn(
    table: XObjectName,
    name: string,
    newName: string
  ): ExecutableStatement {
    return SQL.raw(
      `ALTER TABLE ${this.sqlifier.sqlifyObjectName(
        table
      )} RENAME COLUMN ${this.sqlifier.quoted(name)} TO ${this.sqlifier.quoted(
        newName
      )}`
    );
  }

  renameView(name: XObjectName, newName: string): ExecutableStatement {
    return SQL.raw(
      `ALTER VIEW ${this.sqlifier.sqlifyObjectName(
        name
      )} RENAME TO ${this.sqlifier.quoted(newName)}`
    );
  }

  renameIndex(
    table: XObjectName,
    name: string,
    newName: string
  ): ExecutableStatement {
    return SQL.raw(
      `ALTER INDEX ${this.sqlifier.quoted(name)} RENAME TO ${this.sqlifier.quoted(
        newName
      )}`
    );
  }

  renameSequence(name: XObjectName, newName: string): ExecutableStatement {
    return SQL.raw(
      `ALTER SEQUENCE ${this.sqlifier.sqlifyObjectName(
        name
      )} RENAME TO ${this.sqlifier.quoted(newName)}`
    );
  }

  renameProcedure(name: XObjectName, newName: string): ExecutableStatement {
    return SQL.raw(
      `ALTER PROCEDURE ${this.sqlifier.sqlifyObjectName(
        name
      )} RENAME TO ${this.sqlifier.quoted(newName)}`
    );
  }

  renameFunction(name: XObjectName, newName: string): ExecutableStatement {
    return SQL.raw(
      `ALTER FUNCTION ${this.sqlifier.sqlifyObjectName(
        name
      )} RENAME TO ${this.sqlifier.quoted(newName)}`
    );
  }

  // -------------------- 注释(sqlite 不支持原生 COMMENT,所有注释操作无操作) --------------------

  setTableComment(
    name: XObjectName,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生表注释,已忽略',
      `操作信息: setTableComment(table: ${this.sqlifier.sqlifyObjectName(name)})`
    );
  }

  setViewComment(
    name: XObjectName,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生视图注释,已忽略',
      `操作信息: setViewComment(view: ${this.sqlifier.sqlifyObjectName(name)})`
    );
  }

  setColumnComment(
    table: XObjectName,
    name: string,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生列注释,已忽略',
      `操作信息: setColumnComment(table: ${this.sqlifier.sqlifyObjectName(table)}, column: ${name})`
    );
  }

  setIndexComment(
    table: XObjectName,
    name: string,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生索引注释,已忽略',
      `操作信息: setIndexComment(index: ${name})`
    );
  }

  setConstraintComment(
    table: XObjectName,
    name: string,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生约束注释,已忽略',
      `操作信息: setConstraintComment(constraint: ${name})`
    );
  }

  setSchemaComment(name: string, comment: string | null): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生 schema 注释,已忽略',
      `操作信息: setSchemaComment(schema: ${name})`
    );
  }

  setSequenceComment(
    name: XObjectName,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生序列注释,已忽略',
      `操作信息: setSequenceComment(sequence: ${this.sqlifier.sqlifyObjectName(name)})`
    );
  }

  setProcedureComment(
    name: XObjectName,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生存储过程注释,已忽略',
      `操作信息: setProcedureComment(procedure: ${this.sqlifier.sqlifyObjectName(name)})`
    );
  }

  setFunctionComment(
    name: XObjectName,
    comment: string | null
  ): ExecutableStatement {
    return SQL.annotation(
      'sqlite 不支持原生函数注释,已忽略',
      `操作信息: setFunctionComment(function: ${this.sqlifier.sqlifyObjectName(name)})`
    );
  }

  // -------------------- 删除注释(均走 set*Comment(_, null)) --------------------

  dropSchemaComment(name: string): ExecutableStatement {
    return this.setSchemaComment(name, null);
  }

  dropSequenceComment(name: XObjectName): ExecutableStatement {
    return this.setSequenceComment(name, null);
  }

  dropProcedureComment(name: XObjectName): ExecutableStatement {
    return this.setProcedureComment(name, null);
  }

  dropFunctionComment(name: XObjectName): ExecutableStatement {
    return this.setFunctionComment(name, null);
  }

  dropTableComment(name: XObjectName): ExecutableStatement {
    return this.setTableComment(name, null);
  }

  dropColumnComment(table: XObjectName, name: string): ExecutableStatement {
    return this.setColumnComment(table, name, null);
  }

  dropIndexComment(table: XObjectName, name: string): ExecutableStatement {
    return this.setIndexComment(table, name, null);
  }

  dropConstraintComment(table: XObjectName, name: string): ExecutableStatement {
    return this.setConstraintComment(table, name, null);
  }
}
