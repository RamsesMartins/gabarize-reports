import type { FieldType } from './types';

/** Mapeia o tipo nativo do banco (texto de information_schema/driver) para o tipo de campo do relatório. */
export function mapDbType(dbType: string): FieldType {
  const t = dbType.toLowerCase();
  if (/^(bool|boolean|bit)$/.test(t)) return 'boolean';
  if (/(timestamp|datetime|smalldatetime|^date$|^date\b|^time\b|year)/.test(t)) return 'date';
  if (/(int|serial|numeric|decimal|number|float|double|real|money|dec$)/.test(t)) return 'number';
  return 'string';
}
