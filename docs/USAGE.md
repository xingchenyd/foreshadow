# Measuring upstream token usage

Foreshadow's HTTP proxy counts tokens **only when the upstream stream reports them**. It reads numeric fields from the SSE frames already parsed for prefetch. It sends no extra requests and never adds a usage flag to the request body. The counters contain no prompts, responses, model names, file paths or identifiers. They live in memory for the lifetime of the proxy instance.

## Read the counters

Start the combined proxy and MCP server from your agent host with the following arguments. Replace the upstream URL with the one your client normally uses. Route the client's streaming requests through the corresponding local base URL, for example `http://127.0.0.1:8787/v1` if the original base path was `/v1`. Keep the host connected to stdio while measuring. Closing stdin stops the combined server and discards its counters.

```sh
node dist/cli.js serve --upstream https://api.openai.com --port 8787 --tools read-only --output compact --prefetch balanced
```

In a separate PowerShell terminal, read a snapshot before and after the task. Save both snapshots before closing the host.

```powershell
$uri = 'http://127.0.0.1:8787/_foreshadow/metrics'
$before = (Invoke-RestMethod -Uri $uri).providerUsage
# Run the task in your client and wait for all responses to finish.
$after = (Invoke-RestMethod -Uri $uri).providerUsage
$before, $after | Format-List
```

The standalone `proxy` command also exposes this endpoint. A standalone `mcp` process has no HTTP proxy. Calls to `/_foreshadow/ingest` and local library replays do not enter these counters.

## Interpret a snapshot

This example comes from [two concurrent simulated streams](../tests/provider-usage.test.ts). Both requests received final usage reports.

```json
{
  "activeStreams": 0,
  "completedStreams": 2,
  "reportedStreams": 2,
  "missingUsageStreams": 0,
  "interruptedStreams": 0,
  "inputTokens": 141,
  "outputTokens": 25,
  "cachedInputTokens": 52,
  "cachedInputReportedStreams": 2
}
```

The reported input comprises 89 uncached and 52 cached tokens. Adding the 25 output tokens yields **166** tokens in total. The cached tokens are already included in the 141 input tokens.

| Field | Meaning |
| --- | --- |
| `activeStreams` | Proxied 2xx SSE responses still open. Wait for zero before taking a final snapshot. |
| `completedStreams` | Streams with a recognized terminal marker and a normal HTTP end. Equals reported plus missing usage. |
| `reportedStreams` | Completed streams reporting both input and output as nonnegative safe integers. |
| `missingUsageStreams` | Completed streams with missing or invalid input or output. Their token counts are excluded. |
| `interruptedStreams` | Failed, cancelled or incomplete streams, including streams without a recognized terminal marker. No provisional counts are added. |
| `inputTokens`, `outputTokens` | Cumulative sums across reported streams. Both are `null` before the first valid report. An explicit zero remains zero. |
| `cachedInputTokens`, `cachedInputReportedStreams` | Subtotal and coverage for valid cached input counts between zero and input tokens. The subtotal remains `null` if none were supplied. |

The proxy observes only successful HTTP responses tagged `text/event-stream` with JSON in individual SSE data lines. Non-streaming responses and HTTP errors are outside these counts. Other SSE formats may lack a recognized terminal marker or a usable report. A charge can still occur for an interrupted or unobserved request.

* Chat Completions uses the final `usage.prompt_tokens` and `usage.completion_tokens` before `[DONE]`. The optional cached subset is `usage.prompt_tokens_details.cached_tokens`.
* Responses uses `response.usage.input_tokens` and `response.usage.output_tokens` on `response.completed`. The optional cached subset is `response.usage.input_tokens_details.cached_tokens`.

Repeated frames in the same response contribute at most one report. Independent retries are separate HTTP streams. The proxy does not persist frame contents for accounting. The original stream parser may temporarily buffer incomplete lines while processing them.

## Compare two runs

Use an isolated proxy per run, or subtract snapshots taken with no other traffic. If a counter goes from `null` to a number, use the new number only for the streams that supplied the field. Check that each expected request is covered. A difference in missing or interrupted streams makes totals incomplete. Only derive uncached input when every reported stream has supplied its cached count.

Hold the model, service tier, client, task and tool configuration fixed. Change one option at a time. Compare successful runs alongside elapsed time. The observations count tokens, while fees and subscription credits depend on the provider's pricing, cache policy and service tier. Use the provider's own account records for charges or quota consumption. See the [paired public tasks](PAIRED.md) for measurements on supported official clients.
