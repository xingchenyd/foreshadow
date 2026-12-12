# What does prefetch add to model context?

Foreshadow runs the predictor locally. Its inputs are events already sent by a compatible upstream and the workspace index. It never asks a second LLM what to do next. The default `serve` policy is `balanced`. For a code-reading session, start with `--tools read-only --output compact`. Use `--prefetch off` for a matched control.

## Reproduce the comparison

Run from a clean checkout with Node 22, Python 3.10+ and the normal project dev dependencies.

```sh
npm ci
npm run build
python -m pip install tiktoken==0.12.0
python scripts/count-context.py --out local-token-budget.json
```

The Python tokenizer downloads its public encoding table on first use. The [Node replay](../scripts/replay-context.mjs) communicates exclusively with a local HTTP server and needs no account or model key. The [counting script](../scripts/count-context.py) consumes its output. See the [recorded run](token-budget.json).

The fixture creates 20 files, including multilingual text, LF and CRLF. Each run makes ten scripted requests and ten matching MCP calls. The set includes six reads (one wrong prediction), two listings and two searches. The replay waits for pending prefetches to settle before each call. This deliberately measures reuse and content equivalence. It cannot establish speedups. Request bodies are fixed and compared by SHA-256. The loopback server does not simulate model decisions, billing or a growing conversation.

| Policy | MCP text | Requests forwarded | Extra requests | Local jobs | Completed hits | Result tokens |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Off | Compact | 10 | 0 | 0 | 0 | 1,934 |
| Balanced | Compact | 10 | 0 | 6 | 5 | 1,934 |
| Full | Compact | 10 | 0 | 10 | 9 | 1,934 |
| Balanced | Full | 10 | 0 | 6 | 5 | 3,825 |

All three compact runs returned byte-identical MCP text. Local work changed, including one wasted file read. The full envelope contains source and live timing fields, so its exact token count varies slightly. The counters cover only the requested tasks, with no extra prediction requests.

## Three different comparisons

* **Prefetch alone.** Holding tools, text mode, workload and BPE fixed, the measured increase was **0 tokens** in this replay. The local predictor does consume CPU and I/O. A configured command can itself call external services, so use read-only mode to exclude such work.
* **Output format.** The same results cost 2,327 tokens as minified result objects without telemetry. Compact uses 1,934 tokens (16.9% less). It preserves file contents, row order and search results. A per-call decoder verifies that the original JSON result can be reconstructed. Directory and search results use one column definition per table. Full structured content is retained for MCP clients. Only `content[0].text` is measured here. Clients that consume both representations can have larger inputs.
* **Tool registration.** The nine definitions together cost 700 tokens as minified JSON. The three read-only definitions cost 305 tokens (56.4% less). If a host inserted the latter once on top of a 1,000-token input, that input alone would grow to 1,305 tokens. Hosts may load schemas lazily, cache them, register them repeatedly, or already have equivalent tools. Very small requests can exceed a 1.5× input ratio.

These counts use `o200k_base`, with each text result encoded independently. They omit protocol framing, system instructions, tool call arguments, history retransmission and generated tokens. They are not a rate card, an account quota measurement or a comparison with a provider's fast inference tier. Switching providers or models can also change tokenization. Check [upstream usage coverage](USAGE.md) and the provider's own usage report before claiming savings.

## Practical A/B test

1. Use the same client, project snapshot, model, speed tier, tool set and output format. Alternate `off` and `balanced` in fresh processes. Keep the same sample of tasks and record success and correctness.
2. Record end-to-end elapsed time, tool wait, local CPU and I/O, requests, uncached input, cached input and output. Missing usage must stay unknown. Compare only matched tasks with enough coverage.
3. Apply the provider's actual rates to each category before comparing costs. Report the median, tail latency and extra work on wrong guesses. A change in wall time alone cannot determine the credit ratio.
