export function resolveCoverKeys(desktopCoverKey: string, mobileCoverKey: string): {
  desktop: string;
  mobile: string;
} {
  const desktop = desktopCoverKey || mobileCoverKey;
  return { desktop, mobile: mobileCoverKey || desktop };
}
