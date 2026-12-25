// === REVISIÓN ORTOTIPOGRÁFICA DE LA ESCENA (con diff) ===

// Texto corregido que devolvió la IA (referencia, antes de ediciones del usuario).
let sceneReviewCorrected = '';

// Lanza la revisión de toda la escena activa.
async function reviewScene() {
  const editor = document.getElementById('editor');
  const original = editor.value;

  if (!getActiveTab()) {
    showNotification('No hay ninguna escena abierta', true);
    return;
  }
  if (!original.trim()) {
    showNotification('La escena está vacía', true);
    return;
  }
  const config = await window.electronAPI.getAIConfig();
  if (config.correctionProvider === 'ollama') {
    startOllamaReview(0, original.length);
    return;
  }
  if (!config.apiKey) {
    showNotification('IA no configurada', true);
    return;
  }

  // Preparar el modal en estado "cargando".
  const loading = document.getElementById('scene-review-loading');
  const loadingText = loading.querySelector('p');
  const errorEl = document.getElementById('scene-review-error');
  const content = document.getElementById('scene-review-content');
  loadingText.textContent = 'Revisando la escena...';
  loading.classList.remove('hidden');
  errorEl.classList.add('hidden');
  content.classList.add('hidden');
  openModal('modal-scene-review');

  // El usuario elige en Configuración de IA si la escena se manda entera o
  // por fragmentos, independientemente del proveedor (Claude u Ollama). Con
  // modelos pequeños/locales, mandar la escena entera pierde fidelidad
  // (demasiadas normas que recordar sobre demasiado texto), así que conviene
  // trocear: cada petición es un fragmento corto que el modelo no puede
  // reestructurar a lo grande, pero conserva líneas vecinas como contexto
  // para distinguir diálogo («—») de pensamiento («« »»), algo que se perdía
  // corrigiendo línea a línea de forma aislada. Mandar la escena entera evita
  // ese troceo pero multiplica el tamaño de cada llamada.
  const { sendMode, fragmentLines } = config;
  const result = sendMode === 'fragments'
    ? await correctSceneInBatches(original, loadingText, fragmentLines || 20)
    : await window.electronAPI.callClaude({ selectedText: original, action: 'corregir', maxTokens: 8000 });

  loading.classList.add('hidden');

  if (!result.success) {
    errorEl.textContent = `Error: ${result.error}`;
    errorEl.classList.remove('hidden');
    return;
  }

  const corrected = result.response;
  sceneReviewCorrected = corrected;

  const ops = computeWordDiff(original, corrected);
  renderDiff(ops);
  document.getElementById('scene-review-result').value = corrected;
  content.classList.remove('hidden');
}

// Corrige el texto por lotes de batchSize líneas (configurado por el usuario
// en Configuración de IA) y reconstruye el resultado. Un fragmento corto le
// da al modelo contexto suficiente (distinguir diálogo de pensamiento,
// seguir el hilo de una conversación) sin dejarle tomar decisiones
// editoriales a lo grande. La comparación de líneas ignora las líneas en
// blanco: algunos modelos locales devuelven líneas vacías de más o de menos
// sin tocar el contenido, y eso no debe invalidar una corrección por lo
// demás correcta. Si el lote vuelve con distinto número de líneas CON
// CONTENIDO que el enviado, no se puede mapear la corrección a su posición
// original con seguridad: se descarta ese lote (se conserva tal cual) en vez
// de desalinear el resto.
async function correctSceneInBatches(original, loadingText, batchSize) {
  const lines = original.split('\n');
  const correctedLines = new Array(lines.length);
  const totalBatches = Math.ceil(lines.length / batchSize);

  for (let b = 0; b < totalBatches; b++) {
    const start = b * batchSize;
    const end = Math.min(start + batchSize, lines.length);
    const batch = lines.slice(start, end);

    loadingText.textContent = `Revisando líneas ${start + 1}-${end} de ${lines.length}...`;

    // Lote sin contenido (solo líneas en blanco): no hace falta llamar al modelo.
    if (!batch.some(l => l.trim())) {
      for (let i = start; i < end; i++) correctedLines[i] = lines[i];
      continue;
    }

    const result = await window.electronAPI.callClaude({
      selectedText: batch.join('\n'),
      action: 'corregir',
      maxTokens: 3000
    });

    if (!result.success) return result;

    const correctedBatch = result.response.split('\n');
    const nonEmptyOriginal = batch.filter(l => l.trim() !== '');
    const nonEmptyCorrected = correctedBatch.filter(l => l.trim() !== '');
    const sameLineCount = nonEmptyCorrected.length === nonEmptyOriginal.length;

    // Las líneas en blanco del original se conservan tal cual en su posición;
    // las líneas con contenido se emparejan en orden con las líneas con
    // contenido de la respuesta, ignorando cuántas líneas vacías haya metido
    // o quitado el modelo alrededor.
    let correctedIdx = 0;
    for (let i = start; i < end; i++) {
      const originalLine = lines[i];
      if (!sameLineCount) {
        correctedLines[i] = originalLine;
      } else if (originalLine.trim() === '') {
        correctedLines[i] = originalLine;
      } else {
        correctedLines[i] = nonEmptyCorrected[correctedIdx];
        correctedIdx++;
      }
    }
  }

  return { success: true, response: correctedLines.join('\n') };
}

// Diff por palabras (LCS). Devuelve ops {type:'equal'|'removed'|'added', text}.
function computeWordDiff(original, corrected) {
  // Tokeniza conservando los espacios como tokens propios.
  const a = original.split(/(\s+)/).filter(t => t !== '');
  const b = corrected.split(/(\s+)/).filter(t => t !== '');
  const n = a.length;
  const m = b.length;

  // Tabla LCS en un array plano (n+1)*(m+1).
  const w = m + 1;
  const dp = new Int32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j]
        ? dp[(i + 1) * w + (j + 1)] + 1
        : Math.max(dp[(i + 1) * w + j], dp[i * w + (j + 1)]);
    }
  }

  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'equal', text: a[i] });
      i++; j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
      ops.push({ type: 'removed', text: a[i] });
      i++;
    } else {
      ops.push({ type: 'added', text: b[j] });
      j++;
    }
  }
  while (i < n) { ops.push({ type: 'removed', text: a[i] }); i++; }
  while (j < m) { ops.push({ type: 'added', text: b[j] }); j++; }

  return ops;
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Pinta el original (con eliminaciones) y el corregido (con adiciones).
function renderDiff(ops) {
  let leftHtml = '';
  let rightHtml = '';
  for (const op of ops) {
    const safe = escapeHtml(op.text);
    if (op.type === 'equal') {
      leftHtml += safe;
      rightHtml += safe;
    } else if (op.type === 'removed') {
      leftHtml += `<span class="diff-removed">${safe}</span>`;
    } else if (op.type === 'added') {
      rightHtml += `<span class="diff-added">${safe}</span>`;
    }
  }
  document.getElementById('diff-original').innerHTML = leftHtml;
  document.getElementById('diff-corrected').innerHTML = rightHtml;
}

// Vuelca el resultado editable al editor.
function applySceneReview() {
  const editor = document.getElementById('editor');
  const resultText = document.getElementById('scene-review-result').value;

  editor.value = resultText;
  markTabAsModified();
  updateWordCount();
  closeModal('modal-scene-review');
  showNotification('Correcciones aplicadas');
}

function setupSceneReviewListeners() {
  document.getElementById('btn-review-scene').addEventListener('click', reviewScene);
  document.getElementById('btn-apply-scene-review').addEventListener('click', applySceneReview);

  // Scroll sincronizado entre las cajas Original y Corregido. Un único lock
  // compartido evita el rebote cuando un scroll programático dispara el otro.
  const original = document.getElementById('diff-original');
  const corrected = document.getElementById('diff-corrected');
  let syncing = false;
  const link = (source, target) => {
    source.addEventListener('scroll', () => {
      if (syncing) return;
      syncing = true;
      // Proporcional, para alinear aunque las columnas tengan alturas distintas.
      const max = source.scrollHeight - source.clientHeight;
      const ratio = max > 0 ? source.scrollTop / max : 0;
      target.scrollTop = ratio * (target.scrollHeight - target.clientHeight);
      requestAnimationFrame(() => { syncing = false; });
    });
  };
  link(original, corrected);
  link(corrected, original);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    reviewScene,
    correctSceneInBatches,
    computeWordDiff,
    renderDiff,
    applySceneReview,
    setupSceneReviewListeners
  };
}
