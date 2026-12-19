import * as fs from 'node:fs';
import * as path from 'node:path';

export class PathContainmentError extends Error {
  public readonly code = 'ERR_PATH_CONTAINMENT';
  public readonly attemptedPath: string;

  constructor(attemptedPath: string, message?: string) {
    super(
      message ??
        `Path "${attemptedPath}" escapes workspace containment boundary`
    );
    this.name = 'PathContainmentError';
    this.attemptedPath = attemptedPath;
  }
}

export interface ResolvedWorkspacePath {
  /** Absolute native OS path for fs syscalls */
  absPath: string;
  /** Canonical POSIX workspace-relative path ("" for workspace root, "src/auth/jwt.ts" for files) */
  canonicalRel: string;
}

/**
 * Enforces strict workspace root containment and normalizes Windows/POSIX path separators
 * into canonical forward-slash cache keys.
 */
export class PathGuard {
  public readonly rootAbs: string;
  public readonly rootReal: string;

  constructor(workspaceRoot: string) {
    this.rootAbs = path.resolve(workspaceRoot);
    this.rootReal = fs.existsSync(this.rootAbs)
      ? fs.realpathSync.native(this.rootAbs)
      : this.rootAbs;
  }

  public resolve(inputPath: string = ''): ResolvedWorkspacePath {
    return this.normalize(inputPath, 'foreground');
  }

  /** Read-ahead needs a real, existing, non-aliased path. A failed probe
   * ends here, without synchronously walking nonexistent ancestors. */
  public async resolveExistingUnaliased(inputPath: string): Promise<ResolvedWorkspacePath> {
    const result = this.normalize(inputPath, 'existing');
    const real = await fs.promises.realpath(result.absPath);
    const relative = path.relative(this.rootReal, real);
    if (path.isAbsolute(relative) || relative.split(path.sep).join('/') !== result.canonicalRel) {
      throw new PathContainmentError(inputPath, 'Speculative target must match its real workspace path');
    }
    return result;
  }

  private normalize(inputPath: string, mode: 'foreground' | 'existing'): ResolvedWorkspacePath {
    if (typeof inputPath !== 'string') {
      throw new PathContainmentError(String(inputPath), 'Path must be a string');
    }
    if (inputPath.includes('\0')) {
      throw new PathContainmentError(inputPath, 'Null byte in path is forbidden');
    }

    const trimmed = inputPath.trim();
    if (trimmed === '' || trimmed === '.' || trimmed === './' || trimmed === '.\\') {
      return { absPath: this.rootAbs, canonicalRel: '' };
    }

    // Reject Windows drive-letter paths on non-Windows platforms (e.g. "C:\foo" on Linux)
    if (process.platform !== 'win32' && /^[a-zA-Z]:[\\/]/.test(trimmed)) {
      throw new PathContainmentError(
        inputPath,
        `Cross-drive path "${inputPath}" escapes workspace root`
      );
    }

    // Normalize backslashes to forward slashes so "src\auth\jwt.ts" and "..\..\etc\passwd"
    // resolve identically across both Windows and POSIX platforms.
    const slashNormalized = trimmed.replace(/\\/g, '/');

    // Reject UNC paths on all platforms unless workspace itself is UNC
    if (slashNormalized.startsWith('//') && !this.rootAbs.startsWith('\\\\')) {
      throw new PathContainmentError(inputPath, 'UNC network path is forbidden');
    }

    const absTarget = path.resolve(this.rootAbs, slashNormalized);
    const relToRoot = path.relative(this.rootAbs, absTarget);

    if (
      relToRoot === '..' ||
      relToRoot.startsWith(`..${path.sep}`) ||
      relToRoot.startsWith('../') ||
      path.isAbsolute(relToRoot)
    ) {
      throw new PathContainmentError(inputPath);
    }

    // Foreground access may create missing paths, so check the parent too.
    if (mode === 'foreground') this.verifyRealAncestorContainment(absTarget, inputPath);

    const canonicalRel =
      relToRoot === ''
        ? ''
        : relToRoot
            .split(path.sep)
            .join('/')
            .replace(/\/+$/, '');

    return {
      absPath: absTarget,
      canonicalRel,
    };
  }

  private verifyRealAncestorContainment(absTarget: string, rawInput: string): void {
    // Existing files need one canonical lookup. Only missing components
    // require an ancestor walk. Never accept a failed permission check.
    let cursor = absTarget;
    for (;;) {
      let realCursor: string;
      try {
        realCursor = fs.realpathSync.native(cursor);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
        const parent = path.dirname(cursor);
        if (parent === cursor) throw err;
        cursor = parent;
        continue;
      }
      const relReal = path.relative(this.rootReal, realCursor);
      if (
        relReal === '..' ||
        relReal.startsWith(`..${path.sep}`) ||
        relReal.startsWith('../') ||
        path.isAbsolute(relReal)
      ) {
        throw new PathContainmentError(
          rawInput,
          `Resolved realpath "${realCursor}" escapes workspace root "${this.rootReal}"`
        );
      }
      return;
    }
  }
}
