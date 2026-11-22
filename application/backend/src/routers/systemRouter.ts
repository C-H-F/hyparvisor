import { trpc } from '../trpc.js';
import { featuresRouter } from './system/features.js';
import { hostRouter } from './system/host.js';
import { networkRouter } from './system/network.js';
import { powerRouter } from './system/power.js';
import { recoveryRouter } from './system/recovery.js';
import { storageRouter } from './system/storage.js';
import { updateRouter } from './system/update.js';

export { setWebSocketShellRequestTokenFunction } from './system/host.js';

// The system namespace of the API, one router per topic in ./system. The
// procedures keep their names and paths.
export const systemRouter = trpc.mergeRouters(
  hostRouter,
  updateRouter,
  powerRouter,
  storageRouter,
  recoveryRouter,
  featuresRouter,
  networkRouter
);
