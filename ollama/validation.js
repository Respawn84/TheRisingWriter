// === VALIDACIÓN Y DIFERENCIAS DE UNA CORRECCIÓN ===
// Las calcula el programa: nunca se le piden al modelo.

const MAX_LETTERS = 2;
const COUNTED_SIGNS = ['«', '»', '—', '"', '“', '”'];

// Palabras sin tildes, mayúsculas ni puntuación. La ñ se conserva.
function comparableWords(text) {
  const plain = text.normalize('NFD').replace(/[\u0300\u0301\u0308]/g, '').normalize('NFC').toLowerCase();
  return plain.match(/[\p{L}\p{N}]+/gu) || [];
}

function levenshtein(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = row;
  }
  return prev[b.length];
}

function countSign(text, sign) {
  return text.split(sign).length - 1;
}

// Motivos por los que el párrafo es sospechoso. Lista vacía = fiable.
function findSuspicions(original, corrected) {
  const reasons = [];
  const before = comparableWords(original);
  const after = comparableWords(corrected);

  if (before.length !== after.length) {
    reasons.push(`Cambia el número de palabras (${before.length} → ${after.length})`);
  } else {
    before.forEach((word, i) => {
      if (levenshtein(word, after[i]) > MAX_LETTERS) {
        reasons.push(`Palabra muy distinta: «${word}» → «${after[i]}»`);
      }
    });
  }

  for (const sign of COUNTED_SIGNS) {
    const a = countSign(original, sign);
    const b = countSign(corrected, sign);
    if (a !== b) reasons.push(`Cambia el número de signos ${sign} (${a} → ${b})`);
  }
  return reasons;
}

// Palabras, bloques de espacios y signos sueltos.
function tokenize(text) {
  return text.match(/[\p{L}\p{N}\p{M}]+|\s+|[^\p{L}\p{N}\p{M}\s]/gu) || [];
}

// Cambios mínimos (LCS) como { start, end, original, replacement }, con
// posiciones relativas al texto original.
function computeChanges(original, corrected) {
  const a = tokenize(original);
  const b = tokenize(corrected);
  const w = b.length + 1;
  const dp = new Int32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j]
        ? dp[(i + 1) * w + j + 1] + 1
        : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }

  const changes = [];
  let current = null;
  let i = 0;
  let j = 0;
  let pos = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      current = null;
      pos += a[i].length;
      i++; j++;
      continue;
    }
    if (!current) {
      current = { start: pos, end: pos, original: '', replacement: '' };
      changes.push(current);
    }
    const remove = j >= b.length ||
      (i < a.length && dp[(i + 1) * w + j] >= dp[i * w + j + 1]);
    if (remove) {
      current.original += a[i];
      pos += a[i].length;
      current.end = pos;
      i++;
    } else {
      current.replacement += b[j];
      j++;
    }
  }
  return changes;
}

module.exports = { comparableWords, levenshtein, findSuspicions, computeChanges };
