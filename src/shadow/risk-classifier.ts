import * as path from 'node:path';
import { RiskTier } from '../types.js';
import { ManifestDiffSummary } from './merkle-manifest.js';

const ESSENTIAL_OS_ENV_KEYS = new Set([
  'PATH',
  'Path',
  'PATHEXT',
  'SYSTEMROOT',
  'SystemRoot',
  'WINDIR',
  'windir',
  'COMSPEC',
  'ComSpec',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'SYSTEMDRIVE',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'LANG',
  'LC_ALL',
  'TERM',
  'NODE_ENV',
  'NODE_OPTIONS',
]);

const SECRET_KEY_PATTERNS: readonly RegExp[] = [
  /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|AUTH|COOKIE|BEARER)/i,
  /^(?:AWS_|AZURE_|GCP_|GOOGLE_APPLICATION_|OPENAI_|ANTHROPIC_|DEEPSEEK_|GEMINI_|GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN|DATABASE_URL|POSTGRES_|MYSQL_|REDIS_URL|MONGODB_|STRIPE_|SLACK_|DISCORD_)/i,
];

export interface ScrubbedEnvironment {
  env: NodeJS.ProcessEnv;
  scrubbedKeys: string[];
}

/**
 * Scrubs sensitive API keys, tokens, credentials, and cloud/database connection strings
 * from child shadow processes while guaranteeing current Node binary availability on PATH.
 */
export function scrubEnvironment(
  sourceEnv: NodeJS.ProcessEnv = process.env
): ScrubbedEnvironment {
  const cleanEnv: NodeJS.ProcessEnv = {};
  const scrubbedKeys: string[] = [];

  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    if (ESSENTIAL_OS_ENV_KEYS.has(key)) {
      cleanEnv[key] = value;
      continue;
    }

    const isSecret = SECRET_KEY_PATTERNS.some((re) => re.test(key));
    if (isSecret) {
      scrubbedKeys.push(key);
    } else {
      cleanEnv[key] = value;
    }
  }

  // Ensure the currently executing Node 22 binary directory is always at the front of PATH
  const nodeBinDir = path.dirname(process.execPath);
  const pathKey =
    Object.keys(cleanEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const existingPath = cleanEnv[pathKey] ?? '';
  if (!existingPath.toLowerCase().includes(nodeBinDir.toLowerCase())) {
    cleanEnv[pathKey] = existingPath
      ? `${nodeBinDir}${path.delimiter}${existingPath}`
      : nodeBinDir;
  }

  cleanEnv.FORESHADOW_SHADOW = '1';
  cleanEnv.CI = 'true';

  scrubbedKeys.sort();
  return { env: cleanEnv, scrubbedKeys };
}

interface DestructiveRule {
  pattern: RegExp;
  reason: string;
}

const DESTRUCTIVE_RULES: readonly DestructiveRule[] = [
  {
    pattern: /\brm\s+(?:-[a-zA-Z]*[rf][a-zA-Z]*|--recursive|--force)\b/i,
    reason: 'Recursive or forced file removal (`rm -rf`)',
  },
  {
    pattern: /\b(?:rmdir|rd)\s+[^\r\n]*\/s\b/i,
    reason: 'Windows recursive directory removal (`rmdir /s`)',
  },
  {
    pattern: /\bdel\s+[^\r\n]*\/[sqf]\b/i,
    reason: 'Windows batch file deletion (`del /s /q /f`)',
  },
  {
    pattern: /\bRemove-Item\b[^\r\n]*-Recurse/i,
    reason: 'PowerShell recursive removal (`Remove-Item -Recurse`)',
  },
  {
    pattern: /\bgit\s+(?:reset\s+--hard|clean\s+-[a-zA-Z]*f|push\s+--force|checkout\s+--\s+\.)/i,
    reason: 'Destructive Git history or working-tree wipe',
  },
  {
    pattern: /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i,
    reason: 'Destructive SQL DDL (`DROP` / `TRUNCATE`)',
  },
  {
    pattern:
      /(?:\b(?:rmSync|rmdirSync|rmtree)\s*\(|\.\s*rm\s*\([^\r\n]*recursive)/i,
    reason: 'Programmatic recursive directory tree deletion',
  },
  {
    pattern: /\b(?:mkfs|dd\s+if=|chmod\s+-R\s+777)\b/i,
    reason: 'Low-level filesystem/permission hazard',
  },
];

const READ_PURE_PATTERN =
  /^\s*(?:cat|type|ls|dir|pwd|echo|head|tail|wc|git\s+(?:status|diff|log|branch|show|rev-parse))\b/i;

const VERIFY_SAFE_PATTERN =
  /\b(?:npm\s+(?:test|run\s+(?:test|lint|check|typecheck|build))|node\s+--test|npx\s+tsc|tsc\s+--noEmit|pytest|cargo\s+(?:test|check)|go\s+test|vitest|jest)\b/i;

const CRITICAL_PROJECT_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'Cargo.toml',
  'pyproject.toml',
  'go.mod',
]);

export interface RiskClassification {
  tier: RiskTier;
  reasons: string[];
}

export function classifyCommandStatic(command: string): RiskClassification {
  const reasons: string[] = [];
  for (const rule of DESTRUCTIVE_RULES) {
    if (rule.pattern.test(command)) {
      reasons.push(rule.reason);
    }
  }
  if (reasons.length > 0) {
    return { tier: 'DESTRUCTIVE_HIGH_RISK', reasons };
  }

  if (READ_PURE_PATTERN.test(command) && !/[>]|&&|\|\||;/.test(command)) {
    return {
      tier: 'READ_PURE',
      reasons: ['Static read-only inspection command'],
    };
  }

  if (VERIFY_SAFE_PATTERN.test(command)) {
    return {
      tier: 'VERIFY_SAFE',
      reasons: ['Verification / test runner command'],
    };
  }

  return {
    tier: 'MUTATING_WRITE',
    reasons: ['General shell execution capable of workspace mutation'],
  };
}

export function shouldAirGapDependencyJunctions(
  command: string,
  staticTier: RiskTier
): boolean {
  if (staticTier === 'DESTRUCTIVE_HIGH_RISK') {
    return true;
  }
  // Also air-gap if command mutates package directories or runs recursive removal utilities
  return /\b(?:npm\s+(?:install|i|ci|uninstall|prune)|pnpm\s+(?:add|install)|yarn\s+(?:add|install)|pip\s+install|rm\b|rmdir\b|rmSync\b|rmdirSync\b|rmtree\b|Remove-Item\b|del\b|unlink\b)\b/i.test(
    command
  );
}

export function finalizeCommandRisk(
  staticRisk: RiskClassification,
  delta: ManifestDiffSummary,
  timedOut: boolean
): { tier: RiskTier; staticTier: RiskTier; reasons: string[] } {
  const reasons = [...staticRisk.reasons];
  let tier: RiskTier = staticRisk.tier;

  const criticalDeleted = delta.deleted.filter((p) =>
    CRITICAL_PROJECT_FILES.has(p)
  );
  if (criticalDeleted.length > 0) {
    tier = 'DESTRUCTIVE_HIGH_RISK';
    reasons.push(
      `Deleted critical project manifest(s): ${criticalDeleted.join(', ')}`
    );
  }

  if (delta.deleted.length >= 3) {
    tier = 'DESTRUCTIVE_HIGH_RISK';
    reasons.push(
      `Mass file deletion detected (${delta.deleted.length} tracked files deleted)`
    );
  }

  const hasAnyMutation =
    delta.created.length > 0 ||
    delta.modified.length > 0 ||
    delta.deleted.length > 0;

  if (
    hasAnyMutation &&
    (tier === 'READ_PURE' || tier === 'VERIFY_SAFE')
  ) {
    tier = 'MUTATING_WRITE';
    reasons.push(
      `Command mutated workspace (${delta.created.length} created, ${delta.modified.length} modified, ${delta.deleted.length} deleted)`
    );
  }

  if (timedOut) {
    reasons.push('Command exceeded execution timeout and was forcefully reaped');
  }

  return {
    tier,
    staticTier: staticRisk.tier,
    reasons,
  };
}
