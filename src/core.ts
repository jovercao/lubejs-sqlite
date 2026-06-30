// Temporarily only export what exists for Task 1 compilability
import { DbProviderFactory, DbProvider, register } from 'lubejs';
import { DIALECT, SqliteDbProvider } from './core/provider';
import { SqliteSqlifier, DefaultSqlOptions, SqliteSqlOptions } from './core/sqlifier';
import { SqliteConnection, SqliteConnectOptions } from './core/connection';

export * from './core/provider';
export * from './core/sqlifier';
export * from './core/types';
export * from './core/virtual-translator';
export * from './core/build-in';
export * from './core/date-format';
export * from './core/connection';

/**
 * 连接数据库并返回含数据库连接池的Provider
 * @param config 连接选项
 */
export const driver: DbProviderFactory = function (): DbProvider {
  return new SqliteDbProvider();
};

driver.dialect = DIALECT;

export default driver;

register(DIALECT, driver);
