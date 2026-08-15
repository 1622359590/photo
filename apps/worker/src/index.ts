import { randomUUID } from "node:crypto";

import { processNextMediaJob, processNextRejectedUploadCleanup } from "./processor";

const workerId = `media-worker-${process.pid}-${randomUUID()}`;
let stopping = false;
let currentWork: Promise<unknown> | null = null;

async function main(): Promise<void> {
  while (!stopping) {
    currentWork = processAvailableWork();
    const processed = await currentWork;
    currentWork = null;
    if (!processed && !stopping) await delay(1_000);
  }
}

async function processAvailableWork(): Promise<boolean> {
  const cleanupProcessed = await processNextRejectedUploadCleanup(workerId);
  const mediaProcessed = await processNextMediaJob(workerId);
  return cleanupProcessed || mediaProcessed;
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
