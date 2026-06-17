import {
  Connection,
  ConnectOptions,
  DbProvider,
  ISOLATION_LEVEL,
  Parameter,
  QueryResult,
} from 'lubejs/core';
import {
  prepareParameter,
} from './types';
import { Database, RunResult, Statement } from 'sqlite3';
import { SqliteSqlifier, SqliteSqlOptions } from './sqlifier';
import { basename, join } from 'path';
import { readdirSync, statSync } from 'fs';
import { readdir } from 'fs/promises';

export interface SqliteConnectOptions extends ConnectOptions {
  /**
   * 数据库文件所在的路径
   */
  path: string;
  /**
   * 数据库文件的扩展名（示例 .db），驱动会把path目录下的此扩展名的文件当作数据库使用
   */
  extname: string;
  // mode: 'readonly' | 'readwrite' | 'create' | 'privatecache' | 'sharedcache';
  /**
   * 是否自动附加path目录下的所有数据库
   */
  autoAttach: boolean;
}

const DefaultSqliteOptions: Partial<SqliteConnectOptions> = {
  extname: '.db',
  // 默认数据库
  database: 'default',
};

export class SqliteConnection extends Connection {
  constructor(provider: DbProvider, options: SqliteConnectOptions) {
    super(provider, Object.assign({}, DefaultSqliteOptions, options));
  }

  changeToSysdb(): Promise<void> {
    return this.changeDatabase('master');
  }

  private _connection?: Database;

  public readonly options!: SqliteConnectOptions;

  declare readonly sqlifier: SqliteSqlifier;

  protected async doBeginTrans(isolationLevel: ISOLATION_LEVEL): Promise<void> {
    // await this._connection!.beginTrans(toMssqlIsolationLevel(isolationLevel));
    await this.doQuery(`BEGIN TRANSACTION;`, undefined, true);
  }

  protected async createSavePoint(id: number): Promise<void> {
    await this.doQuery('SAVEPOINT ___trans___' + id, undefined, true);
  }

  protected async rollbackSavePoint(id: number): Promise<void> {
    await this.doQuery('ROLLBACK TO ___trans___' + id, undefined, true);
  }

  protected async doCommit(): Promise<void> {
    await this.doQuery(`COMMIT`, undefined, true);
  }

  protected async doRollback(): Promise<void> {
    await this.doQuery(`ROLLBACK`, undefined, true);
  }

  private resolveDbFile(dbname: string): string {
    return join(this.options.path, dbname + this.options.extname);
  }

  protected async doOpen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this._connection = new Database(
        this.resolveDbFile(this.options.database!),
        (err) => {
          if (err) return reject(err);
          resolve();
        }
      );
    });

    if (this.options.autoAttach) {
      const extname = this.options.extname.toLowerCase();
      const files = (await readdir(this.options.path))
        .map((file) => join(this.options.path, file))
        .filter(
          (file) =>
            file.toLowerCase().endsWith(extname) && statSync(file).isFile()
        );
      // 自动附加数据库
      for (const file of files) {
        const dbname = basename(file.toLowerCase(), extname);
        await this.doQuery(`ATTACH DATABASE ${file} ${dbname}`);
      }
    }
  }

  protected async doClose(): Promise<void> {
    return new Promise((resolve, reject) => {
      this._connection?.close((err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  protected doShutdown(): void {
    this.close().finally();
  }

  /**
   * 获取数据库架构
   */
  getSchema(dbname?: string): any {
    throw new Error(
      'This is a orm use kind, Pls import the full node module `lubejs-sqlite`.'
    );
  }

  protected async doQuery(
    sql: string,
    params?: Parameter[],
    batch?: boolean
  ): Promise<QueryResult<any, any, any>> {
    // const request = this._connection!.prepare(sql);
    const sqlParams: Record<string, any> = {};
    params?.map?.((p) => {
      sqlParams['$' + p.name] = prepareParameter(p);
    });
    if (batch) {
      console.warn(`WARN: Sqlite not supported batch command.`);
    }

    let rows: undefined | any[] = undefined;
    const rowsets: any[] = [];
    let rowsAffected = 0;

    // 多行语句处理
    if (sql.indexOf(this.sqlifier.options.separator) >= 0) {
      const sqls = sql.split(this.sqlifier.options.separator);
      for (const sql of sqls) {
        const res = await this._runSql(sql, sqlParams);
        rowsAffected += res.rowsAffected;
        if (!rows) rows = res.rows;
        rowsets.push();
      }
    } else {
      ({ rows, rowsAffected } = await this._runSql(sql, sqlParams));
      if (rows) {
        rowsets.push(rows);
      }
    }
    return {
      rows: rows as any,
      rowsAffected,
      rowsets: rowsets as any,
    };
  }

  protected _runSql(
    sql: string,
    params: Record<string, any>
  ): Promise<{
    rows?: any[];
    rowsAffected: number;
  }> {
    return new Promise((resolve, reject) => {
      this._connection!.run(sql, params, function (this, error) {
        if (error) return reject(error);
        this.all((error, rows) => {
          if (error) return reject(error);
          resolve({
            rows: rows || undefined,
            rowsAffected: this.changes,
          });
        });
      });
    });
  }

  protected reset(): Promise<void> {
    if (!this.opened) {
      throw new Error(`The connection is not opened yet.`);
    }
    return Promise.resolve();
  }
}
