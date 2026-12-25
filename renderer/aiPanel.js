// === PANEL DE IA ===

// Cada petición del panel anula la anterior.
let aiPanelRequest = 0;

// Lanza una acción del menú contextual con el proveedor de esa tarea.
async function runAIAction(action) {
  const editor = document.getElementById('editor');
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const config = await window.electronAPI.getAIConfig();

  const taskProvider = { corregir: config.correctionProvider, sinonimos: config.synonymsProvider }[action];
  const available = taskProvider === 'ollama' ||
    (taskProvider === 'claude' ? !!config.apiKey : state.aiConnected);
  if (!available) {
    showNotification('IA no configurada');
    return;
  }
  if (!state.selectedText) return;

  if (taskProvider !== 'ollama') callClaude(action);
  else if (action === 'corregir') startOllamaReview(start, end);
  else showOllamaSynonyms(start, end);
}

// Sinónimos con Ollama: una lista de opciones que sustituyen la palabra.
async function showOllamaSynonyms(start, end) {
  const editor = document.getElementById('editor');
  const response = document.getElementById('ai-response');
  const text = editor.value;
  const tabPath = getActiveTab()?.path;

  // Ajusta la selección a la palabra, sin espacios alrededor.
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  const word = text.slice(start, end);
  if (!word) return;
  if (word.includes('\n')) {
    showNotification('Selecciona una sola palabra o expresión', true);
    return;
  }

  if (typeof closeOtherFloatingPanels === 'function') closeOtherFloatingPanels('ai-panel');
  const request = ++aiPanelRequest;
  document.querySelector('#ai-panel h3').textContent = '🤖 Ollama';
  document.getElementById('btn-apply').style.display = 'none';
  document.getElementById('ai-panel').classList.remove('hidden');
  state.claudeResponse = '';
  response.innerHTML = '<div class="loading"><div class="spinner"></div><p>Consultando...</p></div>';

  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = text.indexOf('\n', end);
  const result = await window.electronAPI.ollamaSynonyms({
    paragraph: text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd),
    start: start - lineStart,
    end: end - lineStart
  });
  if (request !== aiPanelRequest) return;

  if (!result.success) {
    response.innerHTML = '<p style="color: var(--danger)"></p>';
    response.firstChild.textContent = `Error: ${result.error}`;
    return;
  }

  state.claudeResponse = result.synonyms.join(', ');
  response.innerHTML = '';
  for (const synonym of result.synonyms) {
    const button = document.createElement('button');
    button.className = 'btn-secondary synonym-option';
    button.textContent = synonym;
    button.addEventListener('click', () => {
      // Si el texto cambió, la posición ya no es segura.
      if (getActiveTab()?.path !== tabPath || editor.value !== text) {
        showNotification('El texto ha cambiado: vuelve a buscar sinónimos', true);
        return;
      }
      editor.value = text.slice(0, start) + synonym + text.slice(end);
      editor.selectionStart = start;
      editor.selectionEnd = start + synonym.length;
      markTabAsModified();
      updateWordCount();
      closeAIPanel();
    });
    response.appendChild(button);
  }
}

// Llamar a Claude API
async function callClaude(action) {
  const request = ++aiPanelRequest;
  document.querySelector('#ai-panel h3').textContent = '🤖 Claude';
  document.getElementById('btn-apply').style.display = '';
  const panel = document.getElementById('ai-panel');
  const response = document.getElementById('ai-response');

  if (typeof closeOtherFloatingPanels === 'function') closeOtherFloatingPanels('ai-panel');
  panel.classList.remove('hidden');
  response.innerHTML = '<div class="loading"><div class="spinner"></div><p>Consultando...</p></div>';
  
  const result = await window.electronAPI.callClaude({
    selectedText: state.selectedText,
    action
  });
  if (request !== aiPanelRequest) return;
  
  if (result.success) {
    response.innerHTML = `<p>${result.response}</p>`;
    state.claudeResponse = result.response;
  } else {
    response.innerHTML = `<p style="color: var(--danger)">Error: ${result.error}</p>`;
  }
}

// Aplicar sugerencia al editor
function applySuggestion() {
  if (!state.claudeResponse) return;
  
  const editor = document.getElementById('editor');
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  editor.value = editor.value.substring(0, start) + state.claudeResponse + editor.value.substring(end);
  document.getElementById('ai-panel').classList.add('hidden');
}

// Copiar sugerencia
function copySuggestion() {
  if (state.claudeResponse) {
    navigator.clipboard.writeText(state.claudeResponse);
    showNotification('Copiado ✓');
  }
}

// Cerrar panel
function closeAIPanel() {
  aiPanelRequest++;
  window.electronAPI.ollamaCancel('synonyms');
  document.getElementById('ai-panel').classList.add('hidden');
}

// Configurar listeners del panel IA
function setupAIPanelListeners() {
  document.getElementById('btn-close-ai').addEventListener('click', closeAIPanel);
  document.getElementById('btn-apply').addEventListener('click', applySuggestion);
  document.getElementById('btn-copy').addEventListener('click', copySuggestion);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    runAIAction,
    callClaude,
    applySuggestion,
    copySuggestion,
    closeAIPanel,
    setupAIPanelListeners
  };
}
