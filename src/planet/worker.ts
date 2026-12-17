import { simulate, type Region, type Border } from './simulation';
import { decode } from '../workers/models';
import { pinned } from '../workers/protocol';
import type { Table } from '../rl/policy';
let table: Table | undefined;
self.onmessage = async ({
  data,
}: {
  data: { base?: string; items?: { r: Region; border: Border }[] };
}) => {
  try {
    if (data.base) {
      const model = await decode(data.base);
      if (model.id !== pinned) throw Error();
      table = model.model.table;
      self.postMessage(true);
      return;
    }
    if (!table || !data.items || data.items.length > 6) throw Error();
    self.postMessage(
      data.items.map(({ r, border }) => simulate(r, table!, border)),
    );
  } catch {
    self.postMessage(null);
  }
};
