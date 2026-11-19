import { randomUUID } from 'node:crypto';
import { createMemoryBillingStore } from './memoryStore.js';
import { runBillingContract } from './store.contract.js';

runBillingContract('memory', async () => ({ store: createMemoryBillingStore(), newUser: async () => randomUUID() }));
