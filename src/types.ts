/**
 * Core type definitions for the Foreshadow speculative & CoW shadow runtime.
 */

export type PrefetchPolicy = 'balanced' | 'off' | 'full';

export type ReasoningFormat =
  | 'openai_reasoning_content'
  | 'inline_think_tag'
  | 'anthropic_thinking_delta'
  | 'openai_responses_summary';

export type ActionKind =
  | 'read_file'
  | 'list_dir'
  | 'grep_search'
  | 'write_file'
  | 'verify_cmd';

export interface ReasoningDeltaEvent {
  format: ReasoningFormat;
  delta: string;
  timestampMs: number;
}

export interface GroundedEntity {
  rawToken: string;
  canonicalPath: string;
  matchKind: 'exact_path' | 'suffix_path' | 'exported_symbol' | 'fuzzy_basename';
  symbolName?: string;
  lineHint?: number;
  confidence: number;
}

export interface ReadFileRequest {
  kind: 'read_file';
  path: string;
  startLine?: number;
  endLine?: number;
}

export interface ReadFileResult {
  path: string;
  content: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  byteLength: number;
  lineEnding: 'LF' | 'CRLF' | 'MIXED';
}

export interface DirEntryInfo {
  name: string;
  relativePath: string;
  type: 'file' | 'directory';
  size: number;
  depth: number;
}

export interface ListDirRequest {
  kind: 'list_dir';
  path?: string;
  maxDepth?: number;
}

export interface ListDirResult {
  path: string;
  maxDepth: number;
  entries: DirEntryInfo[];
  isTruncated: boolean;
}

export interface GrepMatch {
  file: string;
  lineNumber: number;
  column: number;
  lineText: string;
}

export interface GrepSearchRequest {
  kind: 'grep_search';
  pattern: string;
  path?: string;
  isRegex?: boolean;
  caseSensitive?: boolean;
  includeGlob?: string;
  maxResults?: number;
  /** When explicitly requested, capture up to 12 adjacent lines on each side. */
  contextLines?: number;
}

export interface GrepWindow {
  file: string;
  startLine: number;
  endLine: number;
  content: string;
}

export interface GrepSearchResult {
  pattern: string;
  path: string;
  isRegex: boolean;
  caseSensitive: boolean;
  includeGlob?: string;
  matches: GrepMatch[];
  context?: GrepWindow[];
  totalMatches: number;
  isTruncated: boolean;
}

export interface VerifyCmdRequest {
  kind: 'verify_cmd';
  command: string;
  cwd?: string;
  workspaceManifestHash: string;
}

export type ContainmentOperation =
  | ReadFileRequest
  | ListDirRequest
  | GrepSearchRequest
  | VerifyCmdRequest;

export type CacheResolutionSource =
  | 'swan_completed_hit'
  | 'swan_inflight_coalesced'
  | 'direct_execution';

export interface ResolvedToolEnvelope<T> {
  result: T;
  source: CacheResolutionSource;
  waitMs: number;
  savedMsEstimate: number;
  generation: number;
}

export type RiskTier =
  | 'READ_PURE'
  | 'VERIFY_SAFE'
  | 'MUTATING_WRITE'
  | 'DESTRUCTIVE_HIGH_RISK';

export interface FileManifestEntry {
  relativePath: string;
  sha256: string;
  size: number;
  mtimeMs: number;
  mode: number;
}

export interface WorkspaceManifest {
  rootMerkleHash: string;
  files: Map<string, FileManifestEntry>;
  computedAtMs: number;
}

export interface FileDeltaDetail {
  path: string;
  changeType: 'created' | 'modified' | 'deleted';
  beforeSha256?: string;
  afterSha256?: string;
  linesAdded: number;
  linesRemoved: number;
  bytesDelta: number;
  unifiedDiff: string;
}

export interface BlastRadiusReceipt {
  shadowId: string;
  command: string;
  filesystemDelta: {
    baseMerkleRoot: string;
    afterMerkleRoot: string;
    created: string[];
    modified: string[];
    deleted: string[];
    totalLinesAdded: number;
    totalLinesRemoved: number;
    totalBytesDelta: number;
    fileDiffs: FileDeltaDetail[];
  };
  commandRisk: {
    tier: RiskTier;
    staticTier: RiskTier;
    reasons: string[];
  };
  environmentIsolation: {
    shadowRootDir: string;
    cwd: string;
    scrubbedEnvKeys: string[];
    linkedReadOnlyDirs: string[];
    airGappedDependencies: boolean;
  };
  executionTelemetry: {
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    timedOut: boolean;
    durationMs: number;
    snapshotOverheadMs: number;
    stdout: string;
    stderr: string;
  };
  commitSafety: {
    canAutoCommit: boolean;
    requiresHumanApproval: boolean;
    status: 'PENDING' | 'COMMITTED' | 'ROLLED_BACK' | 'CONFLICT_ABORTED';
  };
}

export interface CommitConflict {
  path: string;
  reason:
    | 'HOST_MODIFIED_SINCE_SNAPSHOT'
    | 'HOST_DELETED_SINCE_SNAPSHOT'
    | 'HOST_FILE_CREATED_CONCURRENTLY';
  expectedSha256?: string;
  actualSha256?: string;
}

export interface CommitShadowResult {
  shadowId: string;
  committed: boolean;
  promotedCreated: string[];
  promotedModified: string[];
  promotedDeleted: string[];
  newGeneration: number;
  conflicts: CommitConflict[];
}

export interface ForeshadowMetrics {
  workspaceGeneration: number;
  indexedFiles: number;
  indexedSymbols: number;
  reasoningChunksIngested: number;
  reasoningCharsParsed: number;
  speculationsDispatched: number;
  prefetch: PrefetchPolicy;
  activeSpeculations: number;
  queuedSpeculations: number;
  bogusEnoentPrevented: number;
  totalToolRequests: number;
  swanCompletedHits: number;
  swanInFlightCoalescedHits: number;
  directExecutions: number;
  swanHitRate: number;
  estimatedLatencySavedMs: number;
  shadowRunsExecuted: number;
  shadowCommitsSucceeded: number;
  shadowRollbacks: number;
  shadowConflictsPrevented: number;
  destructiveCommandsIntercepted: number;
  markovMatrix: Record<ActionKind, Record<ActionKind, number>>;
}
