// === SINÓNIMOS CON OLLAMA ===

const { chatJson } = require('./client');

const MAX_SYNONYMS = 5;

const SCHEMA = {
  type: 'object',
  properties: {
    sinonimos: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      maxItems: MAX_SYNONYMS
    }
  },
  required: ['sinonimos'],
  additionalProperties: false
};

const SYSTEM_PROMPT = `Eres un diccionario de sinónimos en español.
Da hasta 5 sinónimos de la palabra indicada que puedan sustituirla en la frase dada.
Mantén género, número, persona y tiempo verbal.
Si hay menos de 5 buenos, da menos.
Responde solo con JSON: {"sinonimos": ["...", "..."]}`;

// Frase que contiene la selección, dentro de su párrafo.
function findSentence(paragraph, start, end) {
  const before = paragraph.slice(0, start);
  const from = Math.max(...['.', '!', '?', '…'].map(s => before.lastIndexOf(s))) + 1;
  const after = paragraph.slice(end).search(/[.!?…]/);
  const to = after === -1 ? paragraph.length : end + after + 1;
  return paragraph.slice(from, to).trim();
}

function isValidSynonyms(data) {
  return data !== null && typeof data === 'object' &&
    Object.keys(data).length === 1 && Array.isArray(data.sinonimos) &&
    data.sinonimos.length >= 1 && data.sinonimos.length <= MAX_SYNONYMS &&
    data.sinonimos.every(s => typeof s === 'string');
}

// Quita vacíos, duplicados y la propia palabra (sin distinguir mayúsculas).
function cleanSynonyms(list, word) {
  const seen = new Set([word.trim().toLowerCase()]);
  return list.map(s => s.trim()).filter(s => {
    const key = s.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function findSynonyms({ word, sentence }, options) {
  const result = await chatJson({
    ...options,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `Palabra: ${word}\nFrase: ${sentence}` }
    ],
    schema: SCHEMA,
    isValid: isValidSynonyms
  });
  if (!result.success) return result;

  const synonyms = cleanSynonyms(result.data.sinonimos, word);
  if (synonyms.length === 0) {
    return { success: false, code: 'empty', error: 'El modelo no encontró sinónimos útiles.' };
  }
  return { success: true, synonyms, inputTokens: result.inputTokens, outputTokens: result.outputTokens };
}

module.exports = { findSentence, cleanSynonyms, findSynonyms };
