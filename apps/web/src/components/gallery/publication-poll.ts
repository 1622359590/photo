export function advancePublicationHighWater(
  current: string,
  pageHighWater: string | null,
  isFirstPage: boolean,
): string {
  return isFirstPage && pageHighWater ? pageHighWater : current;
}
