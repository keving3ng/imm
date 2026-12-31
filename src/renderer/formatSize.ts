const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB'];
const STEP = 1000;
const PRECISE_BELOW = 100;

export function sizeText(bytes: number, unknown: boolean | number): string {
  if (!unknown) return formatSize(bytes);
  return bytes ? `At least ${formatSize(bytes)}` : 'Unknown';
}

export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= STEP && unit < UNITS.length - 1) {
    value /= STEP;
    unit += 1;
  }
  const digits = unit > 0 && value < PRECISE_BELOW ? 1 : 0;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}
