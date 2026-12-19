import { promises as fs, type BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';

// A session can remember which four-character sequences are absent from
// files already searched. A collision only causes a normal read. Never use
// this index as a source of matches or to skip the current directory walk.
const CAP = 4096;
const BITS = 13; // 1 KiB per file
const MAX_BYTES = 128n * 1024n;

interface Signature {
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
  mask: Uint32Array;
}

function slots(text: string, emit: (slot: number) => void): void {
  let window = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    window = (window << 8) | ((code ^ (code >>> 8)) & 255);
    if (i >= 3) emit(Math.imul(window, 0x9e3779b1) >>> (32 - BITS));
  }
}

function stable(stat: BigIntStats, before: bigint): boolean {
  return stat.isFile() && stat.nlink === 1n && stat.ino > 0n &&
    stat.size >= 4n && stat.size <= MAX_BYTES && stat.mtimeNs > 0n && stat.ctimeNs > 0n &&
    stat.mtimeNs < before && stat.ctimeNs < before;
}

export class SearchFilter {
  private readonly entries = new Map<string, Signature>();
  public skipped = 0;

  /** Avoid context-sensitive Unicode lowercasing and unsupported patterns.
   * For a batch every literal must be ruled out before a read can be skipped. */
  public prepare(queries: readonly { pattern: string; isRegex: boolean }[]) {
    if (!queries.length || queries.some(q => q.isRegex || !/^[ -~\u4e00-\u9fff]{4,128}$/.test(q.pattern))) return;
    const checks = queries.map(q => {
      const required: number[] = [];
      slots(q.pattern.toLowerCase(), b => required.push(b));
      return required;
    });
    // Capture the time once, before the scan, to reject recently edited
    // files and files changed while this scan was in progress.
    const before = BigInt(Date.now() - 1000) * 1_000_000n;
    return {
      skip: async (path: string) => {
        const entry = this.entries.get(path);
        if (!entry || checks.some(bits => bits.every(i => entry.mask[i >>> 5] & (1 << (i & 31))))) return false;
        try {
          const live = await fs.stat(path, {bigint: true});
          if (stable(live, before) && entry.dev === live.dev && entry.ino === live.ino &&
              entry.size === live.size && entry.mtimeNs === live.mtimeNs && entry.ctimeNs === live.ctimeNs) {
            this.skipped++;
            return true;
          }
        } catch { /* Let the regular reader handle disappearing or unavailable paths. */ }
        this.entries.delete(path);
        return false;
      },
      observe: (path: string, file: FileHandle) => {
        if (this.entries.has(path) || this.entries.size >= CAP) return;
        // Concurrent with the binary probe, on the very same open handle.
        const pending = file.stat({bigint:true}).catch(() => undefined);
        return async (text: string) => {
          const stat = await pending;
          if (!stat || !stable(stat, before) || this.entries.size >= CAP || text.length < 4) return;
          const {dev, ino, size, mtimeNs, ctimeNs} = stat;
          const mask = new Uint32Array(1 << (BITS - 5));
          slots(text.toLowerCase(), i => { mask[i >>> 5] |= 1 << (i & 31); });
          this.entries.set(path, {dev, ino, size, mtimeNs, ctimeNs, mask});
        };
      },
    };
  }
}
