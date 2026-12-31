import { expect, it } from 'vitest';
import { readPhotosLibrary } from '../src/main/libraryAccess';

const failWith = (message: string, code?: string) => async () => {
  throw Object.assign(new Error(message), { code });
};

it.each([
  ['a macOS newer than any tested one', '27.0', async () => 'photos', 'not been tested with Photos on macOS 27.0'],
  ['a library macOS protects', '26.1', failWith('EPERM: operation not permitted', 'EPERM'), 'Full Disk Access'],
  ['a database macOS protects', '26.1', failWith('Error: in prepare, authorization denied (23)'), 'Full Disk Access'],
  ['a missing library', '26.1', failWith('ENOENT: no such file', 'ENOENT'), 'found no library called “Photos Library”'],
])('says what to do instead of reading %s (ICLOUDMOVE-33)', async (_case, macosVersion, read, message) => {
  await expect(readPhotosLibrary(macosVersion, read)).rejects.toThrow(message);
});
