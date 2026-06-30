// src/core/provider.ts
import { Connection, DbProvider } from 'lubejs/core';
import { SchemaComparator } from 'lubejs/migrate/schema-comparator';
import { SqliteConnection, SqliteConnectOptions } from './connection';
import { SqliteSqlOptions, SqliteSqlifier } from './sqlifier';

export const DIALECT = 'sqlite';

export class SqliteDbProvider implements DbProvider {
  constructor(sqlOptions?: SqliteSqlOptions) {
    this.sqlifier = new SqliteSqlifier(sqlOptions);
  }
  getSchemaComparator(): SchemaComparator {
    throw new Error('This is a orm use kind, Pls import the full node module `lubejs-sqlite`.');
  }
  getMigrateBuilder(): any {
    throw new Error('This is a orm use kind, Pls import the full node module `lubejs-sqlite`.');
  }
  readonly sqlifier: SqliteSqlifier;
  getConnection(options: SqliteConnectOptions): Connection {
    return new SqliteConnection(this, options);
  }
  getSchemaLoader(_connection: SqliteConnection): any {
    throw new Error('This is a orm use kind, Pls import the full node module `lubejs-sqlite`.');
  }
  readonly dialect: string = DIALECT;
}
