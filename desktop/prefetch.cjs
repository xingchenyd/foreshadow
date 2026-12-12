'use strict';

// Keep the Codex thread configuration and the API subprocess on the same CLI contract.
const DEFAULT_PREFETCH = 'adaptive';
const ranked = strategy => strategy === 'adaptive' || strategy === 'smart';

function validPrefetch(strategy, taskType, gitHistory) {
  return (ranked(strategy) || strategy === 'balanced' || strategy === 'off') &&
    ['auto', 'debug', 'test', 'explore', 'edit'].includes(taskType) && typeof gitHistory === 'boolean';
}

function directArgs(cliPath, cwd, strategy, taskType, gitHistory) {
  const args = [cliPath, 'direct', '--workspace', cwd, '--prefetch', strategy];
  if (ranked(strategy)) {
    args.push('--task-type', taskType);
    if (gitHistory) args.push('--git-history');
  }
  return args;
}

module.exports = { DEFAULT_PREFETCH, ranked, validPrefetch, directArgs };
