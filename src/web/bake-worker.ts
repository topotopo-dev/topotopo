import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { bakeOutput, bakePackage, bakeWithLifeline, saveOutputStatus } from './bake.ts';

const stage = process.env.TOPOTOPO_BAKE_OUTPUT!;
if (isMainThread) {
  const [, , dir, type] = process.argv;
  saveOutputStatus(stage, await bakeWithLifeline(dir, type));
  process.exit(0);
} else {
  const { dir, type } = workerData;
  parentPort!.postMessage(type ? await bakeOutput(dir, type, stage) : await bakePackage(dir));
}
