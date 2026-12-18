import { describe, expect, it } from 'vitest';
import { isRelativeDate, resolveRelativeDate, resolveScheduleParams, todayIn } from '../src/schedule/dates';

const TZ = 'America/Sao_Paulo';
// quarta-feira, 15/04/2026 10:00 em São Paulo
const NOW = new Date('2026-04-15T13:00:00Z');
const r = (t: string, now = NOW, tz = TZ) => resolveRelativeDate(t, tz, now);

describe('datas relativas de agendamento', () => {
  it('resolve cada token', () => {
    expect(r('@hoje')).toBe('2026-04-15');
    expect(r('@ontem')).toBe('2026-04-14');
    expect(r('@amanha')).toBe('2026-04-16');
    expect(r('@inicio_semana')).toBe('2026-04-13'); // segunda
    expect(r('@inicio_mes')).toBe('2026-04-01');
    expect(r('@fim_mes')).toBe('2026-04-30');
    expect(r('@inicio_mes_anterior')).toBe('2026-03-01');
    expect(r('@fim_mes_anterior')).toBe('2026-03-31');
    expect(r('@inicio_ano')).toBe('2026-01-01');
    expect(r('@hoje-7')).toBe('2026-04-08');
    expect(r('@hoje+30')).toBe('2026-05-15');
    expect(r('@nada')).toBeNull();
  });
  it('virada de ano e mês de 28/29 dias', () => {
    expect(r('@inicio_mes_anterior', new Date('2026-01-10T12:00:00Z'))).toBe('2025-12-01');
    expect(r('@fim_mes_anterior', new Date('2026-01-10T12:00:00Z'))).toBe('2025-12-31');
    expect(r('@fim_mes', new Date('2028-02-10T12:00:00Z'))).toBe('2028-02-29');
    expect(r('@inicio_semana', new Date('2026-04-12T12:00:00Z'))).toBe('2026-04-06'); // domingo → segunda anterior
  });
  it('usa o fuso: 01:00 UTC ainda é o dia anterior em São Paulo', () => {
    const edge = new Date('2026-04-15T01:00:00Z');
    expect(todayIn(TZ, edge)).toBe('2026-04-14');
    expect(todayIn('UTC', edge)).toBe('2026-04-15');
    expect(r('@hoje', edge, 'Asia/Tokyo')).toBe('2026-04-15');
  });
  it('só troca em parâmetros de data; valor fixo passa; token ruim falha', () => {
    const defs = [{ name: 'a', type: 'date' }, { name: 'b', type: 'string' }, { name: 'c', type: 'date' }];
    expect(resolveScheduleParams(defs, { a: '@hoje', b: '@hoje', c: '2026-01-02' }, TZ, NOW)).toEqual({ a: '2026-04-15', b: '@hoje', c: '2026-01-02' });
    expect(resolveScheduleParams(defs, { a: ['@ontem', '2026-01-01'] }, TZ, NOW)).toEqual({ a: ['2026-04-14', '2026-01-01'] });
    expect(() => resolveScheduleParams(defs, { a: '@semana_que_vem' }, TZ, NOW)).toThrow(/desconhecida/);
    expect(isRelativeDate('@hoje-3')).toBe(true);
    expect(isRelativeDate('@hoje-')).toBe(false);
  });
});
