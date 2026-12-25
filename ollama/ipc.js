// === HANDLERS IPC DE OLLAMA (corrección y sinónimos) ===

const { correctText } = require('./correction');
const { findSentence, findSynonyms } = require('./synonyms');

// Una petición activa por tarea: una nueva cancela la anterior.
const active = { correct: null, synonyms: null };

async function runTask(task, readConfig, work) {
  active[task]?.abort();
  const controller = new AbortController();
  active[task] = controller;
  try {
    const { ollamaUrl, ollamaModel } = await readConfig();
    return await work({ baseUrl: ollamaUrl, model: ollamaModel, signal: controller.signal });
  } catch (error) {
    console.error(`Error Ollama (${task}):`, error);
    return { success: false, code: 'internal', error: error.message };
  } finally {
    if (active[task] === controller) active[task] = null;
  }
}

function registerOllamaHandlers(ipcMain, { readConfig, logTrace }) {
  const trace = (action, model, sentText, response, result) => logTrace({
    action, model, sentText, response,
    inputTokens: result.inputTokens, outputTokens: result.outputTokens, cost: 0
  });

  ipcMain.handle('ollama-correct', (event, { text }) =>
    runTask('correct', readConfig, options => correctText(text, options, {
      onProgress: progress => {
        if (!event.sender.isDestroyed()) event.sender.send('ollama-progress', progress);
      },
      onParagraph: r => trace('corregir', options.model, r.original, r.corrected, r)
    })));

  // `paragraph` es la línea donde está la palabra; start/end, su posición en ella.
  ipcMain.handle('ollama-synonyms', (event, { paragraph, start, end }) =>
    runTask('synonyms', readConfig, async options => {
      const word = paragraph.slice(start, end).trim();
      const sentence = findSentence(paragraph, start, end);
      const result = await findSynonyms({ word, sentence }, options);
      if (result.success) {
        await trace('sinonimos', options.model, `${word}\n${sentence}`, result.synonyms.join(', '), result);
      }
      return result;
    }));

  ipcMain.handle('ollama-cancel', (event, task) => {
    active[task]?.abort();
  });
}

module.exports = { registerOllamaHandlers };
