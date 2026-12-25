// === REVISIÓN DE CORRECCIONES DE OLLAMA (cambios uno a uno) ===
// Nada se escribe en el editor hasta pulsar «Aplicar aceptados».

// Revisión en pantalla; null si no hay:
// { tabPath, lines, firstLine, firstColumn, paragraphs, running, current,
//   total, reviewed, edited, error }
let ollamaReview = null;
let ollamaReviewRun = 0;

// Posición actual de una línea del texto original, o -1 si se ha editado.
// Admite que se hayan añadido o quitado líneas en otra parte del texto.
function locateLine(originalLines, currentLines, line) {
  const delta = currentLines.length - originalLines.length;
  if (delta === 0) return currentLines[line] === originalLines[line] ? line : -1;

  let prefix = 0;
  while (prefix < originalLines.length && originalLines[prefix] === currentLines[prefix]) prefix++;
  if (line < prefix) return line;

  let suffix = 0;
  while (suffix < Math.min(originalLines.length, currentLines.length) - prefix &&
    originalLines[originalLines.length - 1 - suffix] === currentLines[currentLines.length - 1 - suffix]) suffix++;
  return line >= originalLines.length - suffix ? line + delta : -1;
}

// Aplica cambios { start, end, replacement } a una línea, desplazados `column`.
function applyChanges(lineText, changes, column = 0) {
  return [...changes].sort((a, b) => b.start - a.start).reduce(
    (text, c) => text.slice(0, column + c.start) + c.replacement + text.slice(column + c.end),
    lineText
  );
}

// Vuelca los cambios aceptados sobre el texto actual y cuenta los descartados.
function applyAcceptedToText(currentText, review) {
  const current = currentText.split('\n');
  let applied = 0;
  let discarded = 0;
  // Primero se localizan todas las líneas y después se modifican.
  const edits = [];
  for (const p of review.paragraphs) {
    const accepted = (p.changes || []).filter(c => c.status === 'accepted');
    if (accepted.length === 0) continue;
    const line = locateLine(review.lines, current, p.line);
    if (line === -1) discarded += accepted.length;
    else edits.push({ line, accepted, column: p.column });
  }
  for (const { line, accepted, column } of edits) {
    current[line] = applyChanges(current[line], accepted, column);
    applied += accepted.length;
  }
  return { text: current.join('\n'), applied, discarded };
}

// Corrige el tramo [start, end) del editor (toda la escena o la selección).
// Cada párrafo se pinta en cuanto llega.
async function startOllamaReview(start, end) {
  const editor = document.getElementById('editor');
  const text = editor.value;
  const tab = getActiveTab();
  if (!tab) return;
  const run = ++ollamaReviewRun;
  const before = text.slice(0, start).split('\n');
  const review = {
    tabPath: tab.path,
    lines: text.split('\n'),
    firstLine: before.length - 1,
    firstColumn: before[before.length - 1].length,
    paragraphs: [],
    running: true, current: 0, total: 0, reviewed: new Set(), edited: 0, error: null
  };
  ollamaReview = review;
  document.getElementById('ollama-review-list').innerHTML = '';
  updateOllamaReviewStatus();
  openModal('modal-ollama-review');
  // El editor queda debajo del modal: sin foco no recibe teclas por error.
  editor.blur();

  const result = await window.electronAPI.ollamaCorrect({ text: text.slice(start, end), run });
  if (run !== ollamaReviewRun) return;

  // Por si algún aviso no hubiera llegado antes que el resultado final.
  (result.paragraphs || []).forEach(addReviewedParagraph);
  review.running = false;
  review.total = result.total ?? review.total;
  if (!result.success && result.code !== 'cancelled') review.error = result.error;
  if (!review.paragraphs.some(p => p.error || p.changes.length > 0)) {
    document.getElementById('ollama-review-list').innerHTML = '<p class="empty-state">No hay cambios que revisar.</p>';
  }
  updateOllamaReviewStatus();
}

// Añade a la lista un párrafo recién corregido, sin repintar los demás.
function addReviewedParagraph(p) {
  const review = ollamaReview;
  if (review.reviewed.has(p.line)) return;
  review.reviewed.add(p.line);

  const paragraph = {
    ...p,
    line: p.line + review.firstLine,
    // Solo el primer párrafo de una selección empieza a mitad de línea.
    column: p.line === 0 ? review.firstColumn : 0,
    changes: (p.changes || []).map(c => ({ ...c, status: 'pending' }))
  };
  // Lo que se editó mientras se corregía se descarta.
  const current = document.getElementById('editor').value.split('\n');
  if (getActiveTab()?.path !== review.tabPath || locateLine(review.lines, current, paragraph.line) === -1) {
    review.edited++;
    return;
  }
  review.paragraphs.push(paragraph);
  document.getElementById('ollama-review-list')
    .insertAdjacentHTML('beforeend', renderReviewCard(paragraph, review.paragraphs.length - 1));
}

// Párrafo con los cambios marcados dentro del texto.
function renderInlineChanges(p) {
  let html = '';
  let pos = 0;
  for (const c of p.changes) {
    html += escapeHtml(p.original.slice(pos, c.start));
    if (c.original) html += `<span class="diff-removed">${escapeHtml(c.original)}</span>`;
    if (c.replacement) html += `<span class="diff-added">${escapeHtml(c.replacement)}</span>`;
    pos = c.end;
  }
  return html + escapeHtml(p.original.slice(pos));
}

function describeChangeSide(text) {
  if (text === '') return '<em>nada</em>';
  return escapeHtml(text.trim() === '' ? '␣'.repeat(text.length) : text);
}

function renderReviewCard(p, pi) {
  if (p.error) {
    return `<div class="ollama-card suspicious"><div class="ollama-card-warning">⚠ ${escapeHtml(p.error)} El párrafo no se toca.</div>
      <div class="ollama-card-text">${escapeHtml(p.original)}</div></div>`;
  }
  if (p.changes.length === 0) return '';
  const suspicious = p.reasons.length > 0;
  const rows = p.changes.map((c, ci) => `
    <div class="ollama-change ${c.status}">
      <span>${describeChangeSide(c.original)} → ${describeChangeSide(c.replacement)}</span>
      <button class="btn-secondary" data-p="${pi}" data-c="${ci}" data-status="accepted">✓ Aceptar</button>
      <button class="btn-secondary" data-p="${pi}" data-c="${ci}" data-status="rejected">✕ Rechazar</button>
    </div>`).join('');
  return `<div class="ollama-card${suspicious ? ' suspicious' : ''}">
    ${suspicious ? `<div class="ollama-card-warning">⚠ Sospechoso: ${escapeHtml(p.reasons.join('. '))}</div>` : ''}
    <div class="ollama-card-text">${renderInlineChanges(p)}</div>${rows}</div>`;
}

// Línea de estado y botones.
function updateOllamaReviewStatus() {
  const r = ollamaReview;
  const changes = r ? r.paragraphs.flatMap(p => p.changes) : [];
  const accepted = changes.filter(c => c.status === 'accepted').length;
  const running = !!r?.running;

  const parts = [];
  if (r?.error) parts.push(`Error: ${r.error}`);
  if (running) {
    parts.push(r.total ? `Corrigiendo párrafo ${r.current} de ${r.total}...` : 'Consultando a Ollama...');
  } else if (r?.total) {
    parts.push(`${r.reviewed.size} de ${r.total} párrafos revisados.`);
  }
  if (r?.reviewed.size) parts.push(`${r.paragraphs.filter(p => p.changes.length > 0).length} con cambios.`);
  if (r?.edited) parts.push(`${r.edited} descartados porque se editaron mientras tanto.`);
  document.getElementById('ollama-review-message').textContent = parts.join(' ');
  document.getElementById('ollama-review-spinner').style.display = running ? '' : 'none';

  const stop = document.getElementById('btn-ollama-stop');
  stop.style.display = running ? '' : 'none';
  const apply = document.getElementById('btn-ollama-apply');
  apply.disabled = running || accepted === 0;
  apply.title = running ? 'Espera a que termine o pulsa Detener' : '';
  apply.textContent = `Aplicar aceptados (${accepted})`;
  document.getElementById('btn-ollama-accept-all').disabled = changes.length === 0;
}

// «Aceptar todo» deja fuera los sospechosos y respeta lo ya rechazado.
function acceptAllReliable(paragraphs) {
  for (const p of paragraphs) {
    if (p.error || p.reasons.length > 0) continue;
    for (const c of p.changes) if (c.status === 'pending') c.status = 'accepted';
  }
}

function applyOllamaReview() {
  if (!ollamaReview || ollamaReview.running) return;
  if (getActiveTab()?.path !== ollamaReview.tabPath) {
    showNotification('La escena abierta ha cambiado: no se aplica nada', true);
    return;
  }
  const editor = document.getElementById('editor');
  const { text, applied, discarded } = applyAcceptedToText(editor.value, ollamaReview);
  if (applied > 0) {
    editor.value = text;
    markTabAsModified();
    updateWordCount();
  }
  closeModal('modal-ollama-review');
  ollamaReview = null;
  const extra = discarded > 0 ? `, ${discarded} descartados por edición` : '';
  showNotification(`${applied} cambios aplicados${extra}`, applied === 0);
}

// Cerrar el modal cancela la petición en curso y olvida el resultado.
function cancelOllamaReview() {
  ollamaReviewRun++;
  ollamaReview = null;
  window.electronAPI.ollamaCancel('correct');
}

function setupOllamaReviewListeners() {
  const modal = document.getElementById('modal-ollama-review');
  modal.querySelectorAll('.modal-backdrop, .btn-close, .btn-cancel').forEach(el => {
    el.addEventListener('click', cancelOllamaReview);
  });
  document.getElementById('ollama-review-list').addEventListener('click', (e) => {
    const button = e.target.closest('button[data-status]');
    if (!button || !ollamaReview) return;
    const paragraph = ollamaReview.paragraphs[button.dataset.p];
    const change = paragraph.changes[button.dataset.c];
    // Pulsar otra vez la misma opción la deshace.
    change.status = change.status === button.dataset.status ? 'pending' : button.dataset.status;
    button.closest('.ollama-card').outerHTML = renderReviewCard(paragraph, Number(button.dataset.p));
    updateOllamaReviewStatus();
  });
  document.getElementById('btn-ollama-accept-all').addEventListener('click', () => {
    if (!ollamaReview) return;
    acceptAllReliable(ollamaReview.paragraphs);
    document.getElementById('ollama-review-list').innerHTML = ollamaReview.paragraphs.map(renderReviewCard).join('');
    updateOllamaReviewStatus();
  });
  // Detener conserva lo ya corregido; Cancelar lo descarta.
  document.getElementById('btn-ollama-stop').addEventListener('click', () => {
    window.electronAPI.ollamaCancel('correct');
  });
  document.getElementById('btn-ollama-apply').addEventListener('click', applyOllamaReview);
  window.electronAPI.onOllamaProgress(({ run, current, total, paragraph }) => {
    if (run !== ollamaReviewRun || !ollamaReview) return;
    if (paragraph) addReviewedParagraph(paragraph);
    else Object.assign(ollamaReview, { current, total });
    updateOllamaReviewStatus();
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { locateLine, applyChanges, applyAcceptedToText, acceptAllReliable, setupOllamaReviewListeners };
}
