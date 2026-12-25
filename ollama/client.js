// === CLIENTE DE OLLAMA CON SALIDA JSON ===
// Solo se usa desde el proceso principal (y desde las pruebas).

const DEFAULT_URL = 'http://localhost:11434';
const DEFAULT_MODEL = 'qwen3.5:9b';
const TIMEOUT_MS = 120000;

function fail(code, error) {
  return { success: false, code, error };
}

// Una petición a /api/chat. Devuelve el contenido en bruto o un error.
async function requestChat({ baseUrl, model, messages, schema, signal, timeoutMs }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let res;
  let bodyText;
  try {
    res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        think: false,
        format: schema,
        options: { temperature: 0, num_ctx: 8192 },
        keep_alive: '10m'
      }),
      signal: combined
    });
    bodyText = await res.text();
  } catch (error) {
    if (signal?.aborted) return fail('cancelled', 'Operación cancelada.');
    if (timeout.aborted) {
      return fail('timeout', `Ollama no respondió en ${timeoutMs / 1000} s con el modelo «${model}».`);
    }
    return fail('offline', `Ollama no responde en ${baseUrl}. Arráncalo con: ollama serve`);
  }

  let data = null;
  try {
    data = JSON.parse(bodyText);
  } catch {
    // Se trata más abajo, según el código HTTP.
  }

  if (res.status === 404 && /model/i.test(data?.error || '')) {
    return fail('model-missing', `El modelo «${model}» no está instalado. Descárgalo con: ollama pull ${model}`);
  }
  if (!res.ok) return fail('http', `Ollama devolvió el error ${res.status}: ${data?.error || bodyText}`);
  if (typeof data?.message?.content !== 'string') {
    return fail('http', 'Ollama devolvió una respuesta con un formato desconocido.');
  }
  if (data.done_reason === 'length') {
    return fail('truncated', 'La respuesta del modelo llegó cortada.');
  }

  return {
    success: true,
    content: data.message.content,
    inputTokens: data.prompt_eval_count || 0,
    outputTokens: data.eval_count || 0
  };
}

// Pide una respuesta JSON y la comprueba con isValid(). No confía en que el
// modelo respete `format`: si la respuesta no es válida, reintenta una vez.
async function chatJson({ baseUrl, model, messages, schema, isValid, signal, timeoutMs = TIMEOUT_MS }) {
  const url = (baseUrl || DEFAULT_URL).replace(/\/+$/, '');

  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await requestChat({
      baseUrl: url, model: model || DEFAULT_MODEL, messages, schema, signal, timeoutMs
    });
    if (!result.success) return result;

    try {
      const data = JSON.parse(result.content);
      if (isValid(data)) return { ...result, data };
    } catch {
      // JSON inválido: siguiente intento.
    }
  }

  return fail('invalid', 'El modelo no devolvió un JSON válido en dos intentos.');
}

module.exports = { chatJson, DEFAULT_URL, DEFAULT_MODEL, TIMEOUT_MS };
