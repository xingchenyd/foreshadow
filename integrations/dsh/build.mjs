import { copyFile, mkdir } from 'node:fs/promises';

const src = new URL('../../desktop/context-policy.cjs', import.meta.url);
const dir = new URL('./dist/', import.meta.url);
await mkdir(dir, { recursive: true });
await copyFile(src, new URL('context-policy.cjs', dir));
await copyFile(new URL('../../LICENSE', import.meta.url), new URL('LICENSE', dir));
