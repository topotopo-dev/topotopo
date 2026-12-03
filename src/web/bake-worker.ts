import { parentPort, workerData } from 'node:worker_threads';
import { bakePackage } from './bake.ts';

parentPort!.postMessage(await bakePackage(workerData));
