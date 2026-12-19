# Retrieval on public evidence annotations

Use [QASPER v0.3](https://arxiv.org/abs/2105.03011) and [MultiDoc2Dial](https://doc2dial.github.io/multidoc2dial/) to assess which parts of a user's attached material the agent should prepare for a question. This is a local retrieval check. There is no generated answer or model speed measurement. The input includes the current question and all shortlisted documents. The reader, model, prompt envelope, conversational history, memory search, and the higher-level choice of sending a whole file are outside this test.

## Fixed protocol

Development used only the training splits. Compare overlapping term windows at `917577f` against intact paragraph ranking at the commit introducing this protocol. Both use the same term normalizer, optional index and fallback. Freeze the code before opening either evaluation split. Apply to all qualifying questions. Reserve the official **development** split of QASPER and **validation** split of MultiDoc2Dial for this comparison. Documents in the latter can occur in both training and validation dialogues.

- QASPER includes a paper's title, abstract, headings and body in source order with a blank line between paragraphs. Keep papers over 12,000 and up to 400,000 UTF-16 code units. Exclude unanswerable annotations, empty sets, figures and any other set with a target not present verbatim. A question needs one remaining annotation. No answer or annotation goes to the ranker.
- In MultiDoc2Dial use the 2–6 documents referenced by the dialogue's agents as a **known shortlist**, ordered by hash. This is an oracle for file selection. It simulates a user attaching known relevant files and tests passage selection within them. Score adjacent user and agent turns with at least one reference and all target texts available in the correct file. Whitespace is trimmed on these span targets. Documents have a 400,000-unit maximum.
- The per-question limits of 3,500 and 5,600 UTF-16 code units cover text with separators, divided equally between files. Record actual characters including separators and the sum of UTF-8 byte lengths of the serialized span arrays with offsets. JSON is outside the text cap. Neither quantity is a token count.
- A target counts only when it is wholly contained within one returned span from the correct file. Repetition of identical text qualifies. Report the count with at least one complete annotator evidence set, any target, and on eligible QASPER questions any recoverable highlighted phrase. Complete paragraph recall favors a paragraph-based strategy, so require gains on the shorter highlighted phrases too. The last field counts questions that took the intact paragraph path for at least one file.
- Keep the candidate if QASPER complete evidence and highlighted phrase counts both improve at both limits and MultiDoc2Dial complete recall falls by at most one percentage point at either limit. Reject if offsets, substrings, source order, non-overlap or budget checks fail.

## Reproduce

Use Node 22 and Python 3.11+ with the standard library. From a new directory **outside** the checkout, set `ROOT` to the repository path. The historical policy requires Git history. Input archives are pinned by SHA-256. Keep the raw archives and corpora private.

```sh
git -C "$ROOT" show 917577ff942c0f02220de9d2bae9335ded9b5e8c:desktop/context-policy.cjs > baseline.cjs
python "$ROOT/scripts/expanded/grounding.py"
node "$ROOT/scripts/expanded/grounding.cjs" --held held.json baseline.cjs result.json
node "$ROOT/scripts/expanded/grounding.cjs" --check
```

The final command recounts published counters per hashed paper or dialogue offline. To reproduce development metrics use `--train` in both scripts, `train.json` as input and omit the output argument.
