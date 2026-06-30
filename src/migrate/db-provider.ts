// src/migrate/db-provider.ts
import { SqliteConnection, SqliteDbProvider } from '../core';
import { SqliteSchemaLoader } from './schema-loader';
import { SqliteMigrateBuilder } from './migrate-builder';
import { SqliteSchemaComparator } from './schema-comparator';

SqliteDbProvider.prototype.getMigrateBuilder = function (): SqliteMigrateBuilder {
  return new SqliteMigrateBuilder(this);
};

SqliteDbProvider.prototype.getSchemaLoader = function (connection: SqliteConnection): SqliteSchemaLoader {
  return new SqliteSchemaLoader(connection);
};

SqliteDbProvider.prototype.getSchemaComparator = function (): SqliteSchemaComparator {
  return new SqliteSchemaComparator();
};
