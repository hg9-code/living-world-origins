import type { Region, Border } from './simulation';
export class RegionWorker {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
  });
  private busy = false;
  private async request<T>(data: unknown) {
    if (this.busy) throw Error('Region worker occupied');
    this.busy = true;
    try {
      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.worker.terminate();
          reject(Error('Region worker timeout'));
        }, 5000);
        this.worker.onmessage = (e) => {
          clearTimeout(timer);
          if (e.data) resolve(e.data);
          else reject(Error('Invalid simulation input'));
        };
        this.worker.onerror = () => {
          clearTimeout(timer);
          reject(Error('Worker failed'));
        };
        this.worker.postMessage(data);
      });
    } finally {
      this.busy = false;
    }
  }
  init(base: string) {
    return this.request<boolean>({ base });
  }
  run(items: { r: Region; border: Border }[]) {
    return this.request<Region[]>({ items });
  }
  close() {
    this.worker.terminate();
  }
}
