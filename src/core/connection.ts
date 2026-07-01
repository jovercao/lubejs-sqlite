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

  protected async internalQuery(...args: any[]): Promise<QueryResult<any, any, any>> {
    // sqlite 库即文件(或 :memory:),无 CREATE/DROP DATABASE DDL。
    // connectToEmptyDb 等流程会发 dropDatabase.ifExists + createDatabase + changeDatabase,
    // 这里拦截:dropDatabase = 删除当前库所有表(保持连接可用,得到空库语义);
    // createDatabase / changeDatabase = no-op。
    // 注意:必须用 ...args 转发全部参数,否则 query(sql, params) 的 params 会被丢弃
    // (base ConnectionClass.internalQuery 也是 ...args 转发)。
    const stmt = args[0];
    if (DropDatabase.isDropDatabase(stmt)) {
      await this._dropAllTables();
      return { rows: [], rowsAffected: 0, output: {} };
    }
    if (CreateDatabase.isCreateDatabase(stmt)) {
      // 标记库为"已存在且受管理":existsDatabase 用 user_version 判断
      await this._execPragma('user_version = 1');
      return { rows: [], rowsAffected: 0, output: {} };
    }
    return super.internalQuery(...args);
  }

  /**
   * 删除当前库所有用户表(含迁移历史表),提供"空库"语义供测试复用。
   * 保持连接打开,避免后续 query 因 _db undefined 报错。
   * 临时文件库 + 连接池 min:1 下无并发竞态。
   */
  private async _dropAllTables(): Promise<void> {
    if (!this._db) return;
    try {
      const tables = await new Promise<any[]>((resolve, reject) => {
        this._db!.all(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
          (err, rows) => err ? reject(err) : resolve(rows || [])
        );
      });
      await new Promise<void>((resolve, reject) => {
        this._db!.exec('PRAGMA foreign_keys = OFF', (err) => err ? reject(err) : resolve());
      });
      for (const table of tables) {
        await new Promise<void>((resolve, reject) => {
          this._db!.exec(`DROP TABLE IF EXISTS "${table.name}"`, (err) => err ? reject(err) : resolve());
        });
      }
      await new Promise<void>((resolve, reject) => {
        this._db!.exec('PRAGMA foreign_keys = ON', (err) => err ? reject(err) : resolve());
      });
      // 标记库为"空库":existsDatabase 用 user_version 判断
      await this._execPragma('user_version = 0');
    } catch (err) {
      console.warn('Failed to drop all tables:', err);
    }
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
    // :memory: 直接用(每连接独立内存库);文件库用文件路径。
    // 不用 cache=shared:避免多连接共享内存库的竞态(测试用临时文件隔离)。
    this._db = await new Promise<Database>((resolve, reject) => {
      const db = new Database(database, (err) => err ? reject(err) : resolve(db));
    });
    // PRAGMA 收敛(WAL 对 :memory: 被忽略但不报错)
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
    if (!this._db) {
      throw new Error(`SqliteConnection.runCommand: _db is undefined (connection not open). sql=${sql.slice(0, 80)}`);
    }
    const db = this._db;
    const values = params?.map(prepareParameter);

    // 纯注释/空白 SQL(如 migrate-cli 产出的分隔注释行/annotation 注释)跳过:
    // sqlite3 db.all 对无结果集的纯注释 SQL 返回 SQLITE_MISUSE。
    const stripped = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/[;\s]/g, '').trim();
    if (!stripped) {
      return { rows: [], rowsAffected: 0, output: {} };
    }

    // 1. batch 模式且无参: db.exec 多语句执行
    if (batch && (!values || values.length === 0)) {
      await new Promise<void>((resolve, reject) => {
        db.exec(sql, (err) => err ? reject(new Error(`[sqlite exec] ${err.message} | sql=${sql.slice(0,120)}`)) : resolve());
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
          if (err) { reject(new Error(`[sqlite run] ${err.message} | sql=${sql.slice(0,120)}`)); return; }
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
    // 注:sqlite3 对无结果集的语句(注释/annotation/部分 DDL)报 SQLITE_MISUSE,
    // 降级为空结果(migrate-cli 产出的注释命令不应中断流程)。
    const rows: any[] = await new Promise((resolve, reject) => {
      db.all(sql, values || [], (err, rows) => {
        if (err) {
          if (/MISUSE/i.test(err.message)) resolve([]);
          else reject(new Error(`[sqlite all] ${err.message} | sql=${sql.slice(0,120)}`));
          return;
        }
        resolve(rows);
      });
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
