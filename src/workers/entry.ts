import { runtime } from './runtime';
import { roles, transfers, type Role } from './protocol';
const role = self.name as Role;
if (!Object.hasOwn(roles, role)) throw Error('Unknown role');
const handle = runtime(role);
self.onmessage = async (e) => {
  const response = await handle(e.data);
  self.postMessage(response, { transfer: transfers(response.payload) });
};
