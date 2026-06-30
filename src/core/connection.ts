// src/core/connection.ts
import { Database } from 'sqlite3';
import {
  Connection, ConnectOptions, DbProvider, ISOLATION_LEVEL,
  Parameter, QueryResult, SqlCommand, CreateDatabase, DropDatabase,
} from 'lubejs/core';
import { prepareParameter, isolationLevelToSqlite } from './types';
import { SqliteSqlifier, SqliteSqlOptions } from './sqlifier';

export interface SqliteConnectOptions extends ConnectOptions {
  useUTC?: boolean;
  sqlOptions?: SqliteSqlOptions;
}

/**
 * sqlite 连接:支持文件路径或 :memory: URI。
 * 多连接共享内存库用 file::memory:?cache=shared URI。
 */
export class SqliteConnection extends Connection {
  constructor(provider: DbProvider, options: SqliteConnectOptions) {
    super(provider, Object.assign({ useUTC: false }, options));
  }

  public override readonly options!: SqliteConnectOptions;
  declare readonly sqlifier: SqliteSqlifier;

  private _db?: Database;

  protected async internalQuery(stmt: any): Promise<QueryResult<any, any, any>> {
    if (CreateDatabase.isCreateDatabase(stmt) || DropDatabase.isDropDatabase(stmt)) {
      return { rows: [], rowsAffected: 0, output: {} };
    }
    return super.internalQuery(stmt);
  }

  async changeDatabase(name: string): Promise<void> {
    // No-op: SQLite doesn't support database switching
  }

  /**
   * sqlite 无系统库概念,changeToSysdb 为 no-op。
   */
  async changeToSysdb(): Promise<void> {
    // sqlite 库即当前文件,no-op
  }

  protected async doBeginTrans(isolationLevel: ISOLATION_LEVEL): Promise<void> {
    const suffix = isolationLevelToSqlite(isolationLevel);
    await this.runCommand({ sql: `BEGIN${suffix ? ' ' + suffix : ''}` }, true);
  }
  protected async createSavePoint(id: number): Promise<void> {
    await this.runCommand({ sql: 'SAVEPOINT ___trans___' + id }, true);
  }
  protected async rollbackSavePoint(id: number): Promise<void> {
    await this.runCommand({ sql: 'ROLLBACK TO SAVEPOINT ___trans___' + id }, true);
  }
  protected async doCommit(): Promise<void> {
    await this.runCommand({ sql: 'COMMIT' }, true);
  }
  protected async doRollback(): Promise<void> {
    await this.runCommand({ sql: 'ROLLBACK' }, true);
  }

  protected async doOpen(): Promise<void> {
    const database = (this.options as any).database || ':memory:';
    // Use the database path as-is, don't force cache=shared for :memory:
    // because tests need fresh databases each time
    const filename = database;
    this._db = await new Promise<Database>((resolve, reject) => {
      const db = new Database(filename, (err) => err ? reject(err) : resolve(db));
    });
    // PRAGMA 收敛
    await this._execPragma('journal_mode = WAL');
    await this._execPragma('foreign_keys = ON');
  }

  protected async doClose(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this._db?.close(err => err ? reject(err) : resolve());
    });
    this._db = undefined;
  }

  protected doShutdown(): void {
    this.close().finally();
  }

  getSchema(_dbname?: string): any {
    throw new Error('This is a orm use kind, Pls import the full node module `lubejs-sqlite`.');
  }

  private _execPragma(pragma: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this._db!.exec(`PRAGMA ${pragma};`, err => err ? reject(err) : resolve());
    });
  }

  /**
   * 执行 SQL。
   * sqlite3: db.all 返回行;db.run 返回 {changes, lastID}。
   * 参数按 ? 位置顺序绑定。无参多语句走 db.exec(batch)。
   */
  protected async runCommand(
    { sql, params }: SqlCommand,
    batch?: boolean
  ): Promise<QueryResult<any, any, any>> {
    const db = this._db!;
    const values = params?.map(prepareParameter);

    // 1. batch 模式且无参: db.exec 多语句执行
    if (batch && (!values || values.length === 0)) {
      await new Promise<void>((resolve, reject) => {
        db.exec(sql, (err) => err ? reject(err) : resolve());
      });
      return {
        rows: [],
        rowsAffected: 0,
        // sqlite 无原生 OUT 参数,OUT 参数模拟通过 SELECT 结果集实现(延后)
        output: {},
      };
    }

    // 2. 检测写操作(INSERT/UPDATE/DELETE/CREATE/ALTER/DROP)
    const isWriteOp = /^\s*(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\s/i.test(sql);

    if (isWriteOp) {
      // 写操作: db.run 取 changes/lastID
      const runResult = await new Promise<{ changes: number; lastID: number }>((resolve, reject) => {
        db.run(sql, values || [], function(err) {
          if (err) { reject(err); return; }
          resolve({ changes: this.changes, lastID: this.lastID });
        });
      });
      return {
        rows: [],
        rowsAffected: runResult.changes,
        // sqlite 无原生 OUT 参数,OUT 参数模拟通过 SELECT 结果集实现(延后)
        output: {},
      };
    }

    // 3. 读操作/其他: db.all 取行
    const rows: any[] = await new Promise((resolve, reject) => {
      db.all(sql, values || [], (err, rows) => err ? reject(err) : resolve(rows));
    });
    const result: QueryResult<any, any, any> = {
      rows: rows ?? [],
      rowsAffected: 0,
      // sqlite 无原生 OUT 参数,OUT 参数模拟通过 SELECT 结果集实现(延后)
      output: {},
    };
    if (rows && rows.length > 0) result.rowsets = [rows];
    return result;
  }

  protected async reset(): Promise<void> {
    if (!this.opened) throw new Error(`The connection is not opened yet.`);
    if (this.inTransaction) {
      try { await this.runCommand({ sql: 'ROLLBACK' }, true); } catch { /* ignore */ }
    }
  }
}
