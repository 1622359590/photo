export async function processAvailableWork(
  isStopping: () => boolean,
  operations: {
    processCleanup: () => Promise<boolean>;
    processMedia: () => Promise<boolean>;
  },
): Promise<boolean> {
  const cleanupProcessed = await operations.processCleanup();
  if (isStopping()) return cleanupProcessed;
  const mediaProcessed = await operations.processMedia();
  return cleanupProcessed || mediaProcessed;
}
