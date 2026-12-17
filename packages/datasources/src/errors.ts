export type DatasourceErrorCode =
  | 'FORBIDDEN_SQL'
  | 'MISSING_PARAM'
  | 'TIMEOUT'
  | 'ROW_LIMIT'
  | 'CONNECTION'
  | 'QUEUE_TIMEOUT'
  | 'CANCELED'
  | 'QUERY';

export class DatasourceError extends Error {
  constructor(
    public readonly code: DatasourceErrorCode,
    message: string,
    public override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'DatasourceError';
  }
}
