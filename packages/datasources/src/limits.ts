import { DatasourceError } from './errors';

/** Limita execuções simultâneas; os excedentes esperam na fila (FIFO) até `waitMs`. */
export class Semaphore {
  private active = 0;
  private queue: { grant: () => void; timer: NodeJS.Timeout }[] = [];

  constructor(private readonly max: number) {}

  get inUse(): number { return this.active; }
  get waiting(): number { return this.queue.length; }

  acquire(waitMs = 30_000): Promise<() => void> {
    const release = () => {
      this.active--;
      this.queue.shift()?.grant();
    };
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve(once(release));
    }
    return new Promise((resolve, reject) => {
      const entry = {
        grant: () => {
          clearTimeout(entry.timer);
          this.active++;
          resolve(once(release));
        },
        timer: setTimeout(() => {
          this.queue = this.queue.filter((q) => q !== entry);
          reject(new DatasourceError('QUEUE_TIMEOUT', 'Muitas execuções simultâneas nesta conexão; tente novamente'));
        }, waitMs),
      };
      this.queue.push(entry);
    });
  }
}

const once = (fn: () => void) => {
  let done = false;
  return () => { if (!done) { done = true; fn(); } };
};

/** Aplica o limite de linhas sobre um stream. Ao exceder, o `for await` interno é encerrado (cancela a consulta). */
export async function* limitRows<T>(source: AsyncIterable<T>, maxRows: number): AsyncGenerator<T> {
  let n = 0;
  for await (const row of source) {
    if (++n > maxRows) {
      throw new DatasourceError('ROW_LIMIT', `A consulta excedeu o limite de ${maxRows} linhas`);
    }
    yield row;
  }
}
