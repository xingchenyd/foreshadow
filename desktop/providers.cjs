'use strict';

const DEFAULT_BUDGET = 32000;
const PROTOCOLS = {
  openai: { suffix: /\/chat\/completions\/?$/, label: 'Chat Completions', path: '/chat/completions' },
  anthropic: { suffix: /\/v1\/messages\/?$/, label: 'Anthropic Messages', path: '/v1/messages' },
  gemini: { suffix: /\/models\/([^/:]+):(generateContent|streamGenerateContent)\/?$/, label: 'Gemini generateContent', path: '/models/<model>:generateContent' },
};

function validateApi({ endpoint, model, apiKey = '', protocol = 'openai', stream = false, contextBudget = DEFAULT_BUDGET } = {}) {
  if (typeof protocol !== 'string' || !Object.hasOwn(PROTOCOLS, protocol)) throw new Error('未知的 API 协议。');
  if (![16000, 32000, 64000].includes(contextBudget)) throw new Error('请选择有效的上下文预算。');
  const target = typeof endpoint === 'string' ? endpoint.trim() : '';
  const spec = PROTOCOLS[protocol];
  let url;
  try { url = new URL(target); } catch { throw new Error('请输入完整的 ' + spec.label + ' 地址。'); }
  const local = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(target);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('API 必须使用 HTTPS，仅 localhost 和 127.0.0.1 允许 HTTP。');
  }
  const match = spec.suffix.exec(url.pathname);
  if (url.username || url.password || /[\s\\#]/.test(target) || !/^https?:\/\//i.test(target)
      || [...url.searchParams.keys()].some(name => /^(?:(?:(?:x[-_]goog[-_])?api[-_]?)?key|(?:access[-_]?)?token|authorization)$/i.test(name))
      || !match) {
    throw new Error('请填写以 ' + spec.path + ' 结尾的完整地址，不要在地址中填写账号或密钥。');
  }
  if (typeof model !== 'string' || !model.trim() || model.length > 256 || /[\x00-\x1f]/.test(model)) {
    throw new Error('请输入有效的 API 模型名称。');
  }
  if (protocol === 'gemini' && match[1] !== model.trim()) throw new Error('Gemini 地址中的模型必须与模型名称一致。');
  if (typeof apiKey !== 'string' || (!local && !apiKey.trim()) || !/^[!-~]{0,4096}$/.test(apiKey.trim())) {
    throw new Error('请填写有效的 API Key。仅本地服务允许留空。');
  }
  if(protocol==='gemini'){
    stream=match[2]==='streamGenerateContent';
    if(stream&&url.searchParams.get('alt')!=='sse')throw new Error('Gemini 流式地址需要 ?alt=sse。');
  }
  return { endpoint: url.href, model: model.trim(), apiKey: apiKey.trim(),...(stream===true&&{stream:true}),
    ...(protocol !== 'openai' && { protocol }), ...(contextBudget !== DEFAULT_BUDGET && { contextBudget }) };
}

function headers({ protocol, apiKey, stream }) {
  const out = { 'Content-Type': 'application/json', Accept: stream?'text/event-stream, application/json':'application/json' };
  if (protocol === 'anthropic') {
    out['anthropic-version'] = '2023-06-01';
    if (apiKey) out['x-api-key'] = apiKey;
  } else if (protocol === 'gemini') {
    if (apiKey) out['x-goog-api-key'] = apiKey;
  } else if (apiKey) out.Authorization = 'Bearer ' + apiKey;
  return out;
}

// Canonical turns contain one assistant call group followed by all responses in call order.
// Never forward internal event fields, raw provider responses or reasoning blocks.
function format({ protocol, model, stream=false }, messages, tools) {
  const gemini = protocol === 'gemini';
  if (!gemini && protocol !== 'anthropic') {
    return { model, messages: messages.map(m => m.role === 'tool'
      ? { role: 'tool', tool_call_id: m.tool_call_id, content: m.content } : m),
    stream,...(stream&&{stream_options:{include_usage:true}}), ...(tools?.length && { tools }) };
  }

  const system = messages[0].content;
  const turns = [];
  for (let i = 1; i < messages.length; i++) {
    const { role, content, tool_calls: calls } = messages[i];
    if (!calls) {
      turns.push(gemini ? { role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] }
        : { role, content });
      continue;
    }
    const requests = [];
    const results = [];
    for (const call of calls) {
      const result = messages[++i];
      const { name, arguments: input } = call.function;
      const args = JSON.parse(input);
      if (gemini) {
        const id = call.withoutId ? {} : { id: call.id };
        requests.push({ functionCall: { name, args, ...id },
          ...(call.signature && { thoughtSignature: call.signature }) });
        results.push({ functionResponse: { name, ...id,
          response: result.failed ? { error: result.content } : { output: result.content } } });
      } else {
        requests.push({ type: 'tool_use', id: call.id, name, input: args });
        results.push({ type: 'tool_result', tool_use_id: call.id, content: result.content,
          ...(result.failed && { is_error: true }) });
      }
    }
    turns.push(gemini ? { role: 'model', parts: requests } : { role: 'assistant', content: requests });
    turns.push(gemini ? { role: 'user', parts: results } : { role: 'user', content: results });
  }
  if (gemini) {
    return { systemInstruction: { parts: [{ text: system }] }, contents: turns,
      ...(tools?.length && { tools: [{ functionDeclarations: tools.map(({function:f}) =>
        Object.hasOwn(f.parameters,'additionalProperties')
          ? {name:f.name,description:f.description,parametersJsonSchema:f.parameters} : f) }] }) };
  }
  return { model, max_tokens: 4096, system, messages: turns,...(stream&&{stream:true}),
    ...(tools?.length && { tools: tools.map(({ function: f }) =>
      ({ name: f.name, description: f.description, input_schema: f.parameters })) }) };
}

const validCount = n => Number.isSafeInteger(n) && n >= 0;
function usage(input, output, cached, extraInput = 0, extraOutput = 0) {
  if (![input, output, extraInput, extraOutput].every(validCount)) return;
  if (![input + extraInput, output + extraOutput].every(validCount)) return;
  return { type: 'usage', input: input + extraInput, output: output + extraOutput,
    ...(validCount(cached) && { cached }) };
}

function parse({ protocol }, data) {
  if (protocol !== 'anthropic' && protocol !== 'gemini') {
    const u = data?.usage;
    const choice = data?.choices?.[0];
    return { message: choice?.message, incomplete: ['length', 'content_filter'].includes(choice?.finish_reason),
      usage: usage(u?.prompt_tokens, u?.completion_tokens,
      u?.prompt_tokens_details?.cached_tokens) };
  }
  const gemini = protocol === 'gemini';
  const parts = gemini ? data?.candidates?.[0]?.content?.parts : data?.content;
  const calls = [];
  const text = [];
  if (Array.isArray(parts)) for (const part of parts) {
    if (!part || part.thought === true) continue;
    if ((gemini || part.type === 'text') && typeof part.text === 'string') text.push(part.text);
    const op = gemini ? part.functionCall : (part.type === 'tool_use' ? part : null);
    if (!op) continue;
    const withoutId = gemini && op.id === undefined;
    const input = gemini ? op.args ?? {} : op.input;
    if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error('模型工具参数无效。');
    calls.push({ type: 'function', id: withoutId ? 'gemini-' + calls.length : op.id,
      function: { name: op.name, arguments: JSON.stringify(input) },
      ...(withoutId && { withoutId }),
      ...(gemini && typeof part.thoughtSignature === 'string' && { signature: part.thoughtSignature }) });
  }
  const u = data?.usageMetadata;
  const a = data?.usage;
  const incomplete = gemini
    ? ![undefined, null, 'STOP'].includes(data?.candidates?.[0]?.finishReason)
    : ['max_tokens', 'model_context_window_exceeded', 'refusal', 'pause_turn'].includes(data?.stop_reason);
  return { message: { content: text.join(''), tool_calls: calls }, incomplete, usage: gemini
    ? usage(u?.promptTokenCount, u?.candidatesTokenCount, u?.cachedContentTokenCount, 0, u?.thoughtsTokenCount)
    : usage(a?.input_tokens, a?.output_tokens, a?.cache_read_input_tokens,
      (a?.cache_read_input_tokens ?? 0) + (a?.cache_creation_input_tokens ?? 0)) };
}

module.exports = { validateApi, headers, parse, format, DEFAULT_BUDGET, PROTOCOLS };
