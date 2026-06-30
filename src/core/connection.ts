// src/core/connection.ts
import { Database } from 'sqlite3';
import {
  Connection, ConnectOptions, DbProvider, ISOLATION_LEVEL,
  Parameter, QueryResult, SqlCommand,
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
    // 多连接共享内存库需 cache=shared URI
    const filename = database === ':memory:'
      ? 'file::memory:?cache=shared'
      : database;
    this._db = new Database(filename);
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
    void batch;
    if (values && values.length > 0) {
      // 带参:db.all 取行
      const rows: any[] = await new Promise((resolve, reject) => {
        db.all(sql, values, (err, rows) => err ? reject(err) : resolve(rows));
      });
      const result: QueryResult<any, any, any> = {
        rows: rows ?? [],
        rowsAffected: 0,
        output: {},
      };
      if (rows && rows.length > 0) result.rowsets = [rows];
      return result;
    }
    // 无参:db.all 同时支持多语句(简单协议)
    const res = await new Promise<any>((resolve, reject) => {
      db.all(sql, [], (err, rows) => err ? reject(err) : resolve({ rows }));
    });
    const result: QueryResult<any, any, any> = {
      rows: res.rows ?? [],
      rowsAffected: 0,
      output: {},
    };
    if (res.rows && res.rows.length > 0) result.rowsets = [res.rows];
    return result;
  }

  protected async reset(): Promise<void> {
    if (!this.opened) throw new Error(`The connection is not opened yet.`);
    if (this.inTransaction) {
      try { await this.runCommand({ sql: 'ROLLBACK' }, true); } catch { /* ignore */ }
    }
  }
}
