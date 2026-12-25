// === REVISIÓN DE CORRECCIONES DE OLLAMA (cambios uno a uno) ===
// Nada se escribe en el editor hasta pulsar «Aplicar aceptados».

// { tabPath, lines, paragraphs } de la revisión en pantalla; null si no hay.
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

function setOllamaReviewView(view, message) {
  document.getElementById('ollama-review-loading').style.display = view === 'loading' ? '' : 'none';
  document.getElementById('ollama-review-content').style.display = view === 'content' ? '' : 'none';
  if (view === 'loading') document.querySelector('#ollama-review-loading p').textContent = message;
  updateOllamaReviewButtons();
}

// Corrige el tramo [start, end) del editor (toda la escena o la selección).
async function startOllamaReview(start, end) {
  const text = document.getElementById('editor').value;
  const tab = getActiveTab();
  if (!tab) return;
  const run = ++ollamaReviewRun;
  ollamaReview = null;
  document.getElementById('ollama-review-message').textContent = '';
  setOllamaReviewView('loading', 'Consultando a Ollama...');
  openModal('modal-ollama-review');
  // El editor queda debajo del modal: sin foco no recibe teclas por error.
  document.getElementById('editor').blur();

  const result = await window.electronAPI.ollamaCorrect({ text: text.slice(start, end) });
  if (run !== ollamaReviewRun) return;

  const before = text.slice(0, start).split('\n');
  const paragraphs = (result.paragraphs || []).map(p => ({
    ...p,
    line: p.line + before.length - 1,
    // Solo el primer párrafo de una selección empieza a mitad de línea.
    column: p.line === 0 ? before[before.length - 1].length : 0,
    changes: (p.changes || []).map(c => ({ ...c, status: 'pending' }))
  }));
  ollamaReview = { tabPath: tab.path, lines: text.split('\n'), paragraphs };

  // Lo que se editó mientras se corregía se descarta ya.
  const sameTab = getActiveTab()?.path === tab.path;
  const current = document.getElementById('editor').value.split('\n');
  const valid = paragraphs.filter(p => sameTab && locateLine(ollamaReview.lines, current, p.line) !== -1);
  const edited = paragraphs.length - valid.length;
  ollamaReview.paragraphs = valid;

  const withChanges = valid.filter(p => p.changes.length > 0).length;
  const parts = [];
  if (!result.success) parts.push(`Error: ${result.error}`);
  if (result.total !== undefined) {
    parts.push(`${paragraphs.length} de ${result.total} párrafos revisados, ${withChanges} con cambios.`);
  }
  if (edited > 0) parts.push(`${edited} descartados porque se editaron mientras tanto.`);
  document.getElementById('ollama-review-message').textContent = parts.join(' ');
  renderOllamaReview();
  setOllamaReviewView('content');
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

function renderOllamaReview() {
  const list = document.getElementById('ollama-review-list');
  list.innerHTML = ollamaReview.paragraphs.map((p, pi) => {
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
  }).join('') || '<p class="empty-state">No hay cambios que revisar.</p>';
  updateOllamaReviewButtons();
}

function updateOllamaReviewButtons() {
  const changes = ollamaReview ? ollamaReview.paragraphs.flatMap(p => p.changes) : [];
  const accepted = changes.filter(c => c.status === 'accepted').length;
  const apply = document.getElementById('btn-ollama-apply');
  apply.disabled = accepted === 0;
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
  if (!ollamaReview) return;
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
    const change = ollamaReview.paragraphs[button.dataset.p].changes[button.dataset.c];
    // Pulsar otra vez la misma opción la deshace.
    change.status = change.status === button.dataset.status ? 'pending' : button.dataset.status;
    renderOllamaReview();
  });
  document.getElementById('btn-ollama-accept-all').addEventListener('click', () => {
    if (!ollamaReview) return;
    acceptAllReliable(ollamaReview.paragraphs);
    renderOllamaReview();
  });
  document.getElementById('btn-ollama-apply').addEventListener('click', applyOllamaReview);
  window.electronAPI.onOllamaProgress(({ current, total }) => {
    document.querySelector('#ollama-review-loading p').textContent = `Corrigiendo párrafo ${current} de ${total}...`;
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { locateLine, applyChanges, applyAcceptedToText, acceptAllReliable, setupOllamaReviewListeners };
}
