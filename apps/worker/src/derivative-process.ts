import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import type { DerivedImage } from "./derivatives";

export type DerivativeSubprocessInput = {
  inputPath: string;
  outputDir: string;
  timeoutMs: number;
  childPath?: string;
  onSpawn?(pid: number): void;
};

export function runDerivativeSubprocess(input: DerivativeSubprocessInput): Promise<DerivedImage> {
  const childPath = input.childPath ?? fileURLToPath(new URL("./derivative-child.mjs", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [childPath, input.inputPath, input.outputDir], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (child.pid) input.onSpawn?.(child.pid);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, input.timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error("图片处理超时"));
        return;
      }
      if (code !== 0) {
        reject(new Error(stderr.trim() || "图片处理子进程失败"));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as DerivedImage);
      } catch {
        reject(new Error("图片处理子进程响应无效"));
      }
    });
  });
}
