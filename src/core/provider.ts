// src/core/provider.ts
import { Connection, DbProvider } from 'lubejs/core';
import { SchemaComparator } from 'lubejs/migrate/schema-comparator';

export const DIALECT = 'sqlite';

export class SqliteDbProvider implements DbProvider {
  readonly sqlifier: any;
  readonly dialect: string = DIALECT;
  constructor(sqlOptions?: any) {
    this.sqlifier = {} as any;
  }
  getSchemaComparator(): SchemaComparator {
    throw new Error('This is a orm use kind, Pls import the full node module `lubejs-sqlite`.');
  }
  getMigrateBuilder(): any {
    throw new Error('This is a orm use kind, Pls import the full node module `lubejs-sqlite`.');
  }
  getConnection(_options: any): Connection {
    throw new Error('not implemented yet');
  }
  getSchemaLoader(_connection: any): any {
    throw new Error('This is a orm use kind, Pls import the full node module `lubejs-sqlite`.');
  }
}
