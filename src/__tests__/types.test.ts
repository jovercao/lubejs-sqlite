import { expect } from 'chai';
import { DbType, Decimal, Uuid } from 'lubejs/core';
import { sqlifyDbType, parseRawDbType, sqlifyLiteral } from '../core/types';

describe('sqlite types', () => {
  it('sqlifyDbType 正向映射', () => {
    expect(sqlifyDbType(DbType.int32())).to.eq('INTEGER');
    expect(sqlifyDbType(DbType.int64())).to.eq('INTEGER');
    expect(sqlifyDbType(DbType.boolean)).to.eq('INTEGER');
    expect(sqlifyDbType(DbType.string(255))).to.eq('VARCHAR(255)');
    expect(sqlifyDbType(DbType.string(DbType.MAX))).to.eq('TEXT');
    expect(sqlifyDbType(DbType.float64)).to.eq('REAL');
    expect(sqlifyDbType(DbType.binary(DbType.MAX))).to.eq('BLOB');
    expect(sqlifyDbType(DbType.date)).to.eq('TEXT');
    expect(sqlifyDbType(DbType.decimal(10, 2))).to.eq('NUMERIC(10, 2)');
  });

  it('parseRawDbType 反向映射 round-trip', () => {
    expect(parseRawDbType('INTEGER').type).to.eq('INT32');
    expect(parseRawDbType('VARCHAR(255)').type).to.eq('STRING');
    expect(parseRawDbType('TEXT').type).to.eq('STRING');
    expect(parseRawDbType('BLOB').type).to.eq('BINARY');
    expect(parseRawDbType('REAL').type).to.eq('FLOAT64');
    expect(parseRawDbType('NUMERIC(10, 2)').type).to.eq('DECIMAL');
    expect(parseRawDbType('DATETIME').type).to.eq('DATETIME');
  });

  it('sqlifyLiteral 字面量', () => {
    expect(sqlifyLiteral(true, DbType.boolean)).to.eq('1');
    expect(sqlifyLiteral(false, DbType.boolean)).to.eq('0');
    expect(sqlifyLiteral('a\'b', DbType.string(10))).to.eq('\'a\'\'b\'');
    expect(sqlifyLiteral(null, DbType.int32())).to.eq('NULL');
  });
});
