import { SchemaComparator } from 'lubejs';

export class SqliteSchemaComparator extends SchemaComparator {
  ignorePaths = ['tables[].constraints'];

  protected equalsCompartor(defaultSchema: string, left: any, right: any, path: string): boolean | undefined {
    // 列类型:类型亲和度容差
    if (path === 'tables[].columns[].type') {
      const a = typeof left === 'string' ? left.replace(/ /g, '').toUpperCase() : left;
      const b = typeof right === 'string' ? right.replace(/ /g, '').toUpperCase() : right;
      if (a === b) return true;
      if (typeof a === 'string' && typeof b === 'string') {
        // INTEGER 家族:INT32/INT64/INT8/INT16/UINT8/BOOLEAN/ROWFLAG 互容
        const intGroup = ['INTEGER', 'INT', 'INT32', 'INT64', 'INT8', 'INT16', 'UINT8', 'BOOLEAN', 'ROWFLAG', 'TINYINT', 'SMALLINT', 'BIGINT'];
        if (intGroup.includes(a) && intGroup.includes(b)) return true;
        // REAL 家族:FLOAT32/FLOAT64/REAL/DOUBLE 互容
        const realGroup = ['REAL', 'FLOAT32', 'FLOAT64', 'DOUBLE', 'FLOAT', 'DOUBLEPRECISION'];
        if (realGroup.includes(a) && realGroup.includes(b)) return true;
        // TEXT 家族:STRING/FIXEDSTRING/DATE/DATETIME/TIME/GUID/ENUM/JSON/TEXT/VARCHAR/CHAR 互容(长度差异容差)
        const textGroup = ['TEXT', 'STRING', 'FIXEDSTRING', 'DATE', 'DATETIME', 'DATETIMEOFFSET', 'TIME', 'UUID', 'GUID', 'ENUM', 'JSON', 'VARCHAR', 'CHAR', 'CHARACTERVARYING', 'CHARACTER', 'CLOB'];
        if (textGroup.includes(a) && textGroup.includes(b)) return true;
        // BLOB 家族
        const blobGroup = ['BLOB', 'BINARY'];
        if (blobGroup.includes(a) && blobGroup.includes(b)) return true;
        // NUMERIC/DECIMAL 互容
        const numGroup = ['NUMERIC', 'DECIMAL'];
        if (numGroup.includes(a) && numGroup.includes(b)) return true;
      }
      return false;
    }
    // comment:sqlite 无原生 COMMENT,全容差(不触发表重建)
    if (path.endsWith('.comment') || path === 'tables[].columns[].comment' || path === 'tables[].comment' || path === 'tables[].indexes[].comment') {
      return true;
    }
    // 主键名:sqlite 恒 PRIMARY,容差
    if (path === 'tables[].primaryKey.name') return true;
    // 索引方向:loader 统一返 ASC,容差
    if (path.endsWith('.isAscending') || path === 'tables[].indexes[].columns[].isAscending' || path === 'tables[].primaryKey.columns[].isAscending') {
      return true;
    }
    // identity:对于 sqlite，容差策略：
    // - 如果 source.isIdentity = true，target 是 INTEGER PRIMARY KEY（无论是否 AUTOINCREMENT）→ 相同
    // - 否则严格比较
    if (path === 'tables[].columns[].isIdentity') {
      if (left === true || right === true) {
        // 只要有一侧是 identity，我们就认为是兼容的（sqlite 的 INTEGER PRIMARY KEY 就是自增的）
        return true;
      }
      return left === right;
    }
    // FK 名:sqlite 无显式名,容差
    if (path === 'tables[].foreignKeys[].name') return true;
    return super.equalsCompartor(defaultSchema, left, right, path);
  }
}
