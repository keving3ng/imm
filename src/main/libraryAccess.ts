const NEWEST_TESTED_MACOS = 26;
const PERMISSION_CODES = new Set(['EPERM', 'EACCES']);
const PERMISSION_MESSAGE = /authorization denied|operation not permitted/i;

function errorCode(error: unknown): string | undefined {
  return error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
}

function isPermissionError(error: unknown): boolean {
  const code = errorCode(error);
  if (code && PERMISSION_CODES.has(code)) return true;
  return error instanceof Error && PERMISSION_MESSAGE.test(error.message);
}

export function assertTestedMacos(macosVersion: string): void {
  const major = Number.parseInt(macosVersion, 10);
  if (major <= NEWEST_TESTED_MACOS) return;
  throw new Error(
    `This version of the app has not been tested with Photos on macOS ${macosVersion}, so it will not read your library. Look for a newer version of the app.`,
  );
}

export async function readPhotosLibrary<T>(macosVersion: string, read: () => Promise<T>): Promise<T> {
  assertTestedMacos(macosVersion);
  try {
    return await read();
  } catch (error) {
    if (isPermissionError(error)) {
      throw new Error(
        'macOS is not letting this app read your Photos library. Open System Settings > Privacy & Security > Full Disk Access, turn on imm, then quit the app and open it again.',
        { cause: error },
      );
    }
    if (errorCode(error) === 'ENOENT') {
      throw new Error('imm found no library called “Photos Library” in your Pictures folder. That is the only one it reads.', {
        cause: error,
      });
    }
    throw error;
  }
}
