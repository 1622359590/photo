export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { parseEnvironment } = await import("./server/env");
    parseEnvironment();
  }
}
