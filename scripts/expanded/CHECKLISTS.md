# Questions sharing one document

Some instructions ask for several checks on a single long document. The ordinary query ranks the paragraphs for all terms together. This candidate looks for strong evidence for each explicit checklist item first, then spends the remaining space in the usual order. It does not split the model call or allocate another context window. It skips budgets below 3,200 UTF-16 units, where the development check lost evidence, and leaves multiple-choice alternatives unchanged.

Use the filtered [QASPER](GROUNDING.md) source and splits from the earlier single-question evaluation. This is a new grouping of the same papers, not unseen data. Keep every paper with at least two eligible questions. Use up to the first five in source order, numbered and submitted together. Keep the title and abstract. No evidence, answer or keyword from a reference enters an input. Compare the selector at `fd90da4` and this candidate with identical budgets and the same positional index. Do not tune on the grouped development split of QASPER. Development of the scoring rule used the training split only.

For every question, count any annotated paragraph, and separately every paragraph of at least one annotator. Then count papers for which every question meets that second test. Check that offsets recover the exact text and separators fit the budget. Store paper hashes and aggregate counts only. There is no generative model, answer score, billing or timing claim.

At each of 3,200 and 5,880 units require more questions with a complete evidence set, no decrease in any-evidence questions or fully covered papers, and at most one percent more text overall. If the larger budget fails, do not ship. If only the smaller one fails, keep the old behavior below 5,880. Keep the comparison even if the result is negative.

Use the input from [grounding.py](grounding.py) and the two modules `context-policy.cjs` and `linked-passages.cjs` from the control in one folder outside the checkout. Run `node /path/to/scripts/expanded/checklists.cjs --held held.json /control/context-policy.cjs checklists.json` in the private data directory. Recount the published data with `node scripts/expanded/checklists.cjs --check`.

## Outcome

On 211 eligible papers and 697 questions, the grouped selector changed 160 selections at each budget. At 3,200 units, questions with a complete set rose from 171 to 179 and fully covered lists rose from 10 to 11. At 5,880 they went from 291 to 300 and 27 to 32. The respective character totals changed by −0.04% and −0.28%. Both passed. This still leaves 397 questions without a complete set at 5,880, so the agent keeps a reader for the rest. [Per-paper counts](../../docs/checklists.json) include every eligible paper.
