import { ActionKind } from '../types.js';

const ALL_ACTIONS: readonly ActionKind[] = [
  'read_file',
  'list_dir',
  'grep_search',
  'write_file',
  'verify_cmd',
];

type StateKey = ActionKind | 'START';

/**
 * Empirically calibrated coding-agent workflow priors (Dirichlet smoothing base).
 * e.g. grep_search -> read_file(topMatch) -> write_file -> verify_cmd(testSuite).
 */
const PRIOR_DISTRIBUTION: Record<StateKey, Record<ActionKind, number>> = {
  START: {
    list_dir: 0.30,
    grep_search: 0.35,
    read_file: 0.28,
    write_file: 0.04,
    verify_cmd: 0.03,
  },
  list_dir: {
    read_file: 0.52,
    grep_search: 0.28,
    list_dir: 0.12,
    write_file: 0.05,
    verify_cmd: 0.03,
  },
  grep_search: {
    read_file: 0.68,
    grep_search: 0.16,
    list_dir: 0.06,
    write_file: 0.07,
    verify_cmd: 0.03,
  },
  read_file: {
    read_file: 0.42,
    write_file: 0.34,
    grep_search: 0.12,
    verify_cmd: 0.08,
    list_dir: 0.04,
  },
  write_file: {
    verify_cmd: 0.62,
    read_file: 0.18,
    write_file: 0.12,
    grep_search: 0.05,
    list_dir: 0.03,
  },
  verify_cmd: {
    read_file: 0.38,
    write_file: 0.32,
    grep_search: 0.14,
    verify_cmd: 0.12,
    list_dir: 0.04,
  },
};

export interface PredictedAction {
  action: ActionKind;
  probability: number;
}

/**
 * Online First-Order Markov Action-Transition Predictor with Dirichlet prior smoothing.
 */
export class MarkovPredictor {
  private readonly alpha: number;
  private readonly counts: Record<StateKey, Record<ActionKind, number>>;
  private currentState: StateKey = 'START';
  private totalTransitions = 0;

  constructor(alpha: number = 2.0) {
    this.alpha = alpha;
    this.counts = {
      START: this.emptyRow(),
      read_file: this.emptyRow(),
      list_dir: this.emptyRow(),
      grep_search: this.emptyRow(),
      write_file: this.emptyRow(),
      verify_cmd: this.emptyRow(),
    };
  }

  public observe(action: ActionKind): void {
    this.counts[this.currentState][action] += 1;
    this.currentState = action;
    this.totalTransitions += 1;
  }

  public getCurrentState(): StateKey {
    return this.currentState;
  }

  public getTotalTransitions(): number {
    return this.totalTransitions;
  }

  public probability(fromState: StateKey, toAction: ActionKind): number {
    const rowCounts = this.counts[fromState];
    const rowPriors = PRIOR_DISTRIBUTION[fromState];
    let denom = 0;
    for (const k of ALL_ACTIONS) {
      denom += rowCounts[k] + this.alpha * rowPriors[k];
    }
    const numer = rowCounts[toAction] + this.alpha * rowPriors[toAction];
    return numer / denom;
  }

  public predictNext(fromState: StateKey = this.currentState): PredictedAction[] {
    return ALL_ACTIONS.map((action) => ({
      action,
      probability: this.probability(fromState, action),
    })).sort((a, b) => b.probability - a.probability);
  }

  public exportMatrix(): Record<ActionKind, Record<ActionKind, number>> {
    const out = {} as Record<ActionKind, Record<ActionKind, number>>;
    for (const from of ALL_ACTIONS) {
      out[from] = {} as Record<ActionKind, number>;
      for (const to of ALL_ACTIONS) {
        out[from][to] = Number(this.probability(from, to).toFixed(4));
      }
    }
    return out;
  }

  private emptyRow(): Record<ActionKind, number> {
    return {
      read_file: 0,
      list_dir: 0,
      grep_search: 0,
      write_file: 0,
      verify_cmd: 0,
    };
  }
}
