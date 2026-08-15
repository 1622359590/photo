import { randomUUID } from "node:crypto";

import { masterKeyFromBase64 } from "@team-photo/oss/node";

import { processNextMediaJob, processNextRejectedUploadCleanup } from "./processor";
import { processAvailableWork as processWorkerIteration } from "./orchestration";

const workerId = `media-worker-${process.pid}-${randomUUID()}`;
let stopping = false;
let currentWork: Promise<unknown> | null = null;

validateEnvironment();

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

if (process.env.WORKER_STARTUP_SMOKE === "1") {
  console.log("worker startup smoke ok");
} else {
  void main().catch((error: unknown) => {
    console.error("媒体工作进程停止", error instanceof Error ? error.message : "未知错误");
    process.exitCode = 1;
  });
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function validateEnvironment(): void {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const masterKey = process.env.OSS_MASTER_KEY_B64;
  if (!masterKey) throw new Error("OSS_MASTER_KEY_B64 is required");
  masterKeyFromBase64(masterKey);
}
