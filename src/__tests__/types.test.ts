import { expect } from 'chai';
import * as types from '../core/types';

describe('types.ts', () => {
  describe('DbType', () => {
    it('should have all required properties', () => {
      const dbType: types.DbType = {
        type: 'text',
        length: null,
        unsigned: null,
        precision: null,
        scale: null,
        nullable: true,
        comment: null,
        default: null,
        identity: null,
        rowflag: null,
        extra: null
      };
      expect(dbType).to.be.an('object');
      expect(dbType.type).to.equal('text');
      expect(dbType.nullable).to.be.true;
    });
  });

  describe('sqlifyLiteral', () => {
    it('should stringify null', () => {
      expect(types.sqlifyLiteral(null)).to.equal('NULL');
    });

    it('should stringify undefined', () => {
      expect(types.sqlifyLiteral(undefined)).to.equal('NULL');
    });

    it('should stringify numbers', () => {
      expect(types.sqlifyLiteral(123)).to.equal('123');
      expect(types.sqlifyLiteral(-45.67)).to.equal('-45.67');
    });

    it('should stringify booleans', () => {
      expect(types.sqlifyLiteral(true)).to.equal('1');
      expect(types.sqlifyLiteral(false)).to.equal('0');
    });

    it('should stringify strings', () => {
      expect(types.sqlifyLiteral('test')).to.equal("'test'");
      expect(types.sqlifyLiteral("O'Neil")).to.equal("'O''Neil'");
    });

    it('should stringify dates', () => {
      const date = new Date('2023-01-01T12:34:56.789Z');
      // Format to UTC for consistent testing
      const utcDate = new Date(Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
        date.getUTCHours(),
        date.getUTCMinutes(),
        date.getUTCSeconds(),
        date.getUTCMilliseconds()
      ));
      expect(types.sqlifyLiteral(utcDate)).to.equal("'2023-01-01 12:34:56.789'");
    });
  });

  describe('parseRawDbType', () => {
    it('should parse basic types', () => {
      expect(types.parseRawDbType('TEXT')).to.deep.equal({ type: 'text' });
      expect(types.parseRawDbType('INTEGER')).to.deep.equal({ type: 'integer' });
      expect(types.parseRawDbType('BLOB')).to.deep.equal({ type: 'blob' });
    });

    it('should parse types with length', () => {
      expect(types.parseRawDbType('VARCHAR(255)')).to.deep.equal({ type: 'varchar', length: 255 });
      expect(types.parseRawDbType('CHAR(10)')).to.deep.equal({ type: 'char', length: 10 });
    });

    it('should parse decimal types', () => {
      expect(types.parseRawDbType('DECIMAL(10,2)')).to.deep.equal({ type: 'decimal', precision: 10, scale: 2 });
      expect(types.parseRawDbType('NUMERIC(5,0)')).to.deep.equal({ type: 'numeric', precision: 5, scale: 0 });
    });
  });
});
