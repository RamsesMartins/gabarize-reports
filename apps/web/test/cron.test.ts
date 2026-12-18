import { describe, expect, it } from 'vitest';
import { DEFAULT_FREQ, describeCron, parseCron, toCron, type Freq } from '../src/schedules/cron';

const f = (over: Partial<Freq>): Freq => ({ ...DEFAULT_FREQ, ...over });

describe('recorrência amigável <-> cron', () => {
  it('gera a expressão de cada tipo', () => {
    expect(toCron(f({ kind: 'daily', hour: 7, minute: 30 }))).toBe('30 7 * * *');
    expect(toCron(f({ kind: 'weekdays' }))).toBe('0 8 * * 1-5');
    expect(toCron(f({ kind: 'weekly', days: [5, 1, 1] }))).toBe('0 8 * * 1,5');
    expect(toCron(f({ kind: 'weekly', days: [] }))).toBe('0 8 * * 1');
    expect(toCron(f({ kind: 'monthly', dom: 'L' }))).toBe('0 8 L * *');
    expect(toCron(f({ kind: 'custom', raw: ' */10 * * * * ' }))).toBe('*/10 * * * *');
  });
  it('lê de volta o que gerou', () => {
    for (const x of [f({ kind: 'daily', hour: 22, minute: 5 }), f({ kind: 'weekdays' }), f({ kind: 'weekly', days: [0, 3] }), f({ kind: 'monthly', dom: '15' }), f({ kind: 'monthly', dom: 'L' })]) {
      const back = parseCron(toCron(x));
      expect(back.kind).toBe(x.kind);
      expect(toCron(back)).toBe(toCron(x));
    }
  });
  it('o que não cabe nos modelos vira personalizada', () => {
    expect(parseCron('*/15 * * * *').kind).toBe('custom');
    expect(parseCron('0 8 31 * *').kind).toBe('custom'); // dia 31 não existe em todo mês
    expect(parseCron('0 25 * * *').kind).toBe('custom');
    expect(parseCron('0 8 1 * 1').kind).toBe('custom');
  });
  it('descreve em português', () => {
    expect(describeCron('0 8 * * *')).toBe('Todo dia, às 08:00');
    expect(describeCron('30 17 * * 1-5')).toBe('Dias úteis (seg a sex), às 17:30');
    expect(describeCron('0 9 * * 1,3')).toBe('Toda segunda, quarta, às 09:00');
    expect(describeCron('0 9 * * 0')).toBe('Todo domingo, às 09:00');
    expect(describeCron('0 6 1 * *')).toBe('No dia 1 de cada mês, às 06:00');
    expect(describeCron('0 6 L * *')).toBe('No último dia de cada mês, às 06:00');
    expect(describeCron('*/15 * * * *')).toBe('Personalizada (*/15 * * * *)');
  });
});
