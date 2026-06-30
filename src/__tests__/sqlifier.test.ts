import { expect } from 'chai';
import { SQL, DbType } from 'lubejs';
import { SqliteSqlifier } from '../core/sqlifier';

describe('sqlite sqlifier', () => {
  const sf = new SqliteSqlifier();

  function sqlify(cmd: any): string {
    return (sf.sqlify(cmd) as any).sql as string;
  }

  it('quoted 双引号', () => {
    expect(sf.quoted('table')).to.eq('"table"');
    expect(sf.quoted('table"name')).to.eq('"table""name"');
  });

  it('sqlifyParameter 返回 ?', () => {
    const params: any[] = [];
    const result = (sf as any).sqlifyParameter({ value: 123 }, params);
    expect(result).to.eq('?');
    expect(params).to.have.length(1);
  });

  it('sqlifyOffsetLimit 支持 LIMIT/OFFSET', () => {
    const select = {
      $limit: 2,
      $offset: 1
    } as any;
    const sql = (sf as any).sqlifyOffsetLimit(select);
    expect(sql).to.include('LIMIT 2');
    expect(sql).to.include('OFFSET 1');
  });

  it('sqlifyOffsetLimit 支持 TOP → LIMIT', () => {
    const select = {
      $top: 5
    } as any;
    const sql = (sf as any).sqlifyOffsetLimit(select);
    expect(sql).to.include('LIMIT 5');
  });

  it('mergeCommand 拼接 ? 参数无需重编号', () => {
    const cmd1 = { sql: 'INSERT INTO t1 VALUES (?)', params: [{ value: 1 }] };
    const cmd2 = { sql: 'INSERT INTO t1 VALUES (?)', params: [{ value: 2 }] };
    const merged = sf.mergeCommand([cmd1, cmd2] as any);
    expect((merged as any).sql).to.include('?');
    expect((merged as any).params).to.have.length(2);
  });

  it('sqlifyExecute 用 SELECT 而非 CALL', () => {
    const exec = {
      $proc: { $name: 'myproc' }
    } as any;
    const cmd = (sf as any).sqlifyExecute(exec);
    expect(cmd.sql).to.include('SELECT');
    expect(cmd.sql).not.to.include('CALL');
  });

  it('不支持的操作抛错', () => {
    expect(() => (sf as any).sqlifyCreateDatabase({ $name: 'mydb' })).to.throw('Sqlite does not support CREATE DATABASE');
    expect(() => (sf as any).sqlifyCreateSchema({ $name: 'myschema' })).to.throw('Sqlite does not support schemas');
  });
});
