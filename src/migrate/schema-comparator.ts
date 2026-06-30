import { SchemaComparator } from 'lubejs';

/**
 * SQLite 架构比较器(占位,Task 8 填充)。
 */
export class SqliteSchemaComparator extends SchemaComparator {
  ignorePaths = ['tables[].constraints'];
}
