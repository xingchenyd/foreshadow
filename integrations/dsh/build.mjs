import { copyFile, mkdir } from 'node:fs/promises';

const dir = new URL('./dist/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const source of ['context-policy.cjs', 'linked-passages.cjs']) {
  await copyFile(new URL('../../desktop/' + source, import.meta.url), new URL(source, dir));
}
await copyFile(new URL('../../LICENSE', import.meta.url), new URL('LICENSE', dir));
