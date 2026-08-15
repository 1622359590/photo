import { randomUUID } from "node:crypto";

import { processNextMediaJob, processNextRejectedUploadCleanup } from "./processor";
import { processAvailableWork as processWorkerIteration } from "./orchestration";

const workerId = `media-worker-${process.pid}-${randomUUID()}`;
let stopping = false;
let currentWork: Promise<unknown> | null = null;

async function main(): Promise<void> {
  while (!stopping) {
    currentWork = runAvailableWork();
    const processed = await currentWork;
    currentWork = null;
    if (!processed && !stopping) await delay(1_000);
  }
}

async function runAvailableWork(): Promise<boolean> {
  return processWorkerIteration(
    () => stopping,
    {
      processCleanup: () => processNextRejectedUploadCleanup(workerId),
      processMedia: () => processNextMediaJob(workerId),
    },
  );
}

process.once("SIGTERM", () => {
  stopping = true;
  void Promise.race([currentWork ?? Promise.resolve(), delay(45_000)]).finally(() => process.exit(0));
});

void main().catch((error: unknown) => {
  console.error("媒体工作进程停止", error instanceof Error ? error.message : "未知错误");
  process.exitCode = 1;
});

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
