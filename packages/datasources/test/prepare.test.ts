import { describe, expect, it } from 'vitest';
import { DatasourceError, extractParamNames, mapDbType, prepareQuery } from '../src';
import { guardSql } from '../src/guard';

const SQL = 'SELECT * FROM vendas WHERE regiao = $P{regiao} AND valor > $P{min} AND valor < $P{min} + 1000';

describe('prepareQuery: tradução de binds por dialeto', () => {
  const params = { regiao: 'Sul', min: 10 };

  it('postgres: $n, reaproveitando o índice do mesmo parâmetro', () => {
    const q = prepareQuery(SQL, 'postgres', params);
    expect(q.sql).toBe('SELECT * FROM vendas WHERE regiao = $1 AND valor > $2 AND valor < $2 + 1000');
    expect(q.positional).toEqual(['Sul', 10]);
  });

  it('mysql: ? por ocorrência, em ordem', () => {
    const q = prepareQuery(SQL, 'mysql', params);
    expect(q.sql).toBe('SELECT * FROM vendas WHERE regiao = ? AND valor > ? AND valor < ? + 1000');
    expect(q.positional).toEqual(['Sul', 10, 10]);
  });

  it('mssql: @p_nome nomeado', () => {
    const q = prepareQuery(SQL, 'mssql', params);
    expect(q.sql).toContain('regiao = @p_regiao');
    expect(q.named).toEqual({ p_regiao: 'Sul', p_min: 10 });
  });

  it('oracle: :p_nome nomeado', () => {
    const q = prepareQuery(SQL, 'oracle', params);
    expect(q.sql).toContain('regiao = :p_regiao');
    expect(q.named).toEqual({ p_regiao: 'Sul', p_min: 10 });
  });

  it('valores nunca entram no SQL (injeção vira dado)', () => {
    const evil = "x'; DROP TABLE vendas; --";
    for (const d of ['postgres', 'mysql', 'mssql', 'oracle'] as const) {
      const q = prepareQuery(SQL, d, { regiao: evil, min: 1 });
      expect(q.sql).not.toContain('DROP');
      expect(JSON.stringify([q.positional, q.named])).toContain('DROP TABLE');
    }
  });

  it('parâmetro ausente', () => {
    expect(() => prepareQuery(SQL, 'postgres', { regiao: 'x' })).toThrowError(/"min"/);
  });

  it('parâmetros do tipo date viram Date local à meia-noite', () => {
    const q = prepareQuery('SELECT 1 FROM t WHERE d >= $P{d}', 'postgres', { d: '2026-03-09' }, { d: 'date' });
    const v = q.positional[0] as Date;
    expect(v).toBeInstanceOf(Date);
    expect([v.getFullYear(), v.getMonth(), v.getDate(), v.getHours()]).toEqual([2026, 2, 9, 0]);
  });

  it('não substitui $P{} dentro de literais, identificadores e comentários', () => {
    const q = prepareQuery(
      `SELECT '$P{literal}' AS a, "$P{ident}" FROM t -- $P{comentario}\n WHERE x = $P{real}`,
      'postgres',
      { real: 1 },
    );
    expect(q.sql).toContain("'$P{literal}'");
    expect(q.sql).toContain('"$P{ident}"');
    expect(q.positional).toEqual([1]);
    expect(q.sql).not.toContain('comentario');
  });

  it('extractParamNames', () => {
    expect(extractParamNames(SQL, 'postgres')).toEqual(['regiao', 'min']);
  });
});

describe('guardSql: somente leitura', () => {
  const ok = (sql: string, d: 'postgres' | 'mysql' | 'mssql' | 'oracle' = 'postgres') =>
    expect(() => prepareQuery(sql, d)).not.toThrow();
  const bad = (sql: string, d: 'postgres' | 'mysql' | 'mssql' | 'oracle' = 'postgres') =>
    expect(() => prepareQuery(sql, d)).toThrow(DatasourceError);

  it('aceita SELECT, WITH, parênteses e ; final', () => {
    ok('select 1');
    ok('  SELECT a FROM t;  ');
    ok('WITH x AS (SELECT 1) SELECT * FROM x');
    ok('(SELECT 1) UNION (SELECT 2)');
    ok('SELECT 1 FROM DUAL;', 'oracle');
  });

  it('rejeita escrita e DDL', () => {
    bad('DELETE FROM t');
    bad('UPDATE t SET a = 1');
    bad('INSERT INTO t VALUES (1)');
    bad('DROP TABLE t');
    bad('SELECT * INTO nova FROM t', 'mssql');
    bad('SELECT * FROM t FOR UPDATE');
    bad('WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d');
    bad("SELECT * FROM t INTO OUTFILE '/tmp/x'", 'mysql');
    bad('EXEC sp_who', 'mssql');
    bad('CALL proc()', 'mysql');
  });

  it('rejeita múltiplas instruções', () => {
    bad('SELECT 1; SELECT 2');
    bad('SELECT 1; DROP TABLE t');
  });

  it('comentários não escondem comandos nem são executados', () => {
    bad('/* ok */ DELETE FROM t');
    bad('-- SELECT\nDELETE FROM t');
    expect(prepareQuery('SELECT 1 -- DELETE FROM t', 'postgres').sql).toBe('SELECT 1');
    expect(prepareQuery('SELECT/**/1', 'postgres').sql).toBe('SELECT 1');
  });

  it('palavras proibidas dentro de literais e identificadores não bloqueiam', () => {
    ok(`SELECT 'delete me' AS msg FROM t`);
    ok('SELECT "update", `drop` FROM t', 'mysql');
    ok('SELECT [delete] FROM t', 'mssql');
    ok('SELECT updated_at, created_by FROM t');
    ok(`SELECT q'[ ; DROP ]' FROM DUAL`, 'oracle');
    ok(`SELECT $$ ; DROP $$ AS x`);
  });

  it('escapes por dialeto: \\\' no MySQL fecha só com aspas reais', () => {
    ok(`SELECT 'it\\'s; DELETE' AS x`, 'mysql');
    bad(`SELECT 'it''s'; DELETE FROM t`, 'postgres');
  });

  it('só SELECT/WITH como primeira instrução', () => {
    bad('VACUUM');
    bad('SHOW TABLES', 'mysql');
  });
});

describe('mapDbType', () => {
  it('classifica tipos nativos', () => {
    expect(mapDbType('integer')).toBe('number');
    expect(mapDbType('numeric')).toBe('number');
    expect(mapDbType('NUMBER')).toBe('number');
    expect(mapDbType('double precision')).toBe('number');
    expect(mapDbType('timestamp without time zone')).toBe('date');
    expect(mapDbType('date')).toBe('date');
    expect(mapDbType('datetime2')).toBe('date');
    expect(mapDbType('boolean')).toBe('boolean');
    expect(mapDbType('bit')).toBe('boolean');
    expect(mapDbType('varchar')).toBe('string');
    expect(mapDbType('text')).toBe('string');
  });
});

describe('guardSql: funções de arquivo, rede e administração', () => {
  const blocked = [
    "SELECT pg_read_file('/etc/passwd')", "SELECT pg_read_binary_file('/etc/passwd')", "SELECT * FROM pg_ls_dir('/')", "SELECT pg_stat_file('/etc/passwd')",
    "SELECT lo_import('/etc/passwd')", "SELECT lo_export(1, '/tmp/x')", "SELECT dblink('host=x', 'select 1')", "SELECT dblink_exec('x','y')",
    'SELECT pg_terminate_backend(123)', 'SELECT pg_cancel_backend(123)', 'SELECT pg_reload_conf()', "SELECT set_config('x','y',false)",
    "SELECT LOAD_FILE('/etc/passwd')", 'SELECT BENCHMARK(100000000, MD5(1))', "SELECT GET_LOCK('x', 600)", "SELECT sys_exec('id')",
    "SELECT UTL_HTTP.request('http://x') FROM dual", 'SELECT * FROM OPENROWSET(BULK \'x\', SINGLE_CLOB) a',
    'SELECT PG_READ_FILE(\'x\')', 'SELECT\npg_read_file\n(\'x\')',
  ];
  it.each(blocked)('bloqueia %s', (sql) => {
    for (const d of ['postgres', 'mysql', 'mssql', 'oracle'] as const) expect(() => guardSql(sql, d)).toThrow(/não permitida|SELECT\/WITH|Múltiplas/);
  });

  it('não bloqueia o mesmo texto quando é dado (literal, identificador entre aspas ou comentário)', () => {
    expect(() => guardSql("SELECT 'pg_read_file' AS fn, 'lo_import' AS x", 'postgres')).not.toThrow();
    expect(() => guardSql('SELECT "load_file" FROM t', 'postgres')).not.toThrow();
    expect(() => guardSql('SELECT `benchmark` FROM t', 'mysql')).not.toThrow();
    expect(() => guardSql('SELECT 1 /* pg_read_file */', 'postgres')).not.toThrow();
    expect(() => guardSql("SELECT * FROM t WHERE nome = 'dblink'", 'postgres')).not.toThrow();
  });

  it('comentário versionado do MySQL não chega ao banco (seria executado pelo servidor)', () => {
    const segs = guardSql('SELECT 1 /*!50000 , SLEEP(100) */', 'mysql');
    expect(segs.map((s) => s.text).join('')).not.toMatch(/SLEEP|50000|\/\*/);
  });

  it('consultas comuns continuam passando', () => {
    for (const sql of ['SELECT a, b FROM t WHERE c = $1', 'WITH x AS (SELECT 1 AS n) SELECT n FROM x', 'SELECT COUNT(*), SUM(v) FROM t GROUP BY d', "SELECT now(), current_setting('TimeZone')"]) {
      expect(() => guardSql(sql, 'postgres')).not.toThrow();
    }
  });
});

describe('prepareQuery: listas e $X{IN}', () => {
  const sql = 'SELECT * FROM t WHERE a IN ($P{ids}) AND b = $P{b}';
  it('lista expande em um bind por item (cada dialeto)', () => {
    const p = { ids: [1, 2, 3], b: 'x' };
    expect(prepareQuery(sql, 'postgres', p)).toMatchObject({ sql: 'SELECT * FROM t WHERE a IN ($1, $2, $3) AND b = $4', positional: [1, 2, 3, 'x'] });
    expect(prepareQuery(sql, 'mysql', p)).toMatchObject({ sql: 'SELECT * FROM t WHERE a IN (?, ?, ?) AND b = ?', positional: [1, 2, 3, 'x'] });
    expect(prepareQuery(sql, 'mssql', p)).toMatchObject({ sql: 'SELECT * FROM t WHERE a IN (@p_ids__0, @p_ids__1, @p_ids__2) AND b = @p_b', named: { p_ids__0: 1, p_ids__1: 2, p_ids__2: 3, p_b: 'x' } });
    expect(prepareQuery(sql, 'oracle', p).sql).toBe('SELECT * FROM t WHERE a IN (:p_ids__0, :p_ids__1, :p_ids__2) AND b = :p_b');
  });
  it('lista usada duas vezes reaproveita os binds no postgres', () => {
    const q = prepareQuery('SELECT 1 WHERE a IN ($P{l}) OR b IN ($P{l})', 'postgres', { l: ['a', 'b'] });
    expect(q.sql).toBe('SELECT 1 WHERE a IN ($1, $2) OR b IN ($1, $2)');
    expect(q.positional).toEqual(['a', 'b']);
  });
  it('lista vazia vira NULL; valores nunca entram no SQL', () => {
    expect(prepareQuery('SELECT 1 WHERE a IN ($P{l})', 'mysql', { l: [] }).sql).toBe('SELECT 1 WHERE a IN (NULL)');
    expect(prepareQuery(sql, 'mysql', { ids: ["1'); DROP TABLE t;--"], b: 'x' }).sql).not.toContain('DROP');
  });
  it('$X{IN, coluna, param}: com valores vira IN; vazio/nulo vira 1=1', () => {
    const x = 'SELECT * FROM t WHERE $X{IN, t.cat, cats} AND ativo = 1';
    expect(prepareQuery(x, 'postgres', { cats: ['a', 'b'] })).toMatchObject({ sql: 'SELECT * FROM t WHERE t.cat IN ($1, $2) AND ativo = 1', positional: ['a', 'b'] });
    expect(prepareQuery(x, 'postgres', { cats: [] }).sql).toBe('SELECT * FROM t WHERE 1=1 AND ativo = 1');
    expect(prepareQuery(x, 'postgres', { cats: null }).sql).toBe('SELECT * FROM t WHERE 1=1 AND ativo = 1');
    expect(prepareQuery(x, 'mysql', { cats: 'solo' })).toMatchObject({ sql: 'SELECT * FROM t WHERE t.cat IN (?) AND ativo = 1', positional: ['solo'] });
  });
  it('$X{IN} só aceita identificador simples como coluna e conta como parâmetro', () => {
    expect(prepareQuery('SELECT 1 WHERE $X{IN, a) OR (1=1, c}', 'mysql', { c: [1] }).sql).toContain('$X{IN, a) OR');
    expect(extractParamNames('SELECT 1 WHERE $X{IN, t.cat, cats} AND x = $P{y}', 'postgres').sort()).toEqual(['cats', 'y']);
  });
  it('datas em lista são convertidas item a item', () => {
    const q = prepareQuery('SELECT 1 WHERE d IN ($P{ds})', 'mysql', { ds: ['2026-01-02'] }, { ds: 'date' });
    expect(q.positional[0]).toBeInstanceOf(Date);
  });
});
