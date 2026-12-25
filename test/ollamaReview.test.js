const test = require('node:test');
const assert = require('node:assert/strict');
const { locateLine, applyChanges, applyAcceptedToText, acceptAllReliable } = require('../renderer/ollamaReview');

const change = (start, end, replacement, status = 'accepted') => ({ start, end, replacement, status });

test('aplica solo los cambios aceptados y no toca nada más', () => {
  const text = '  —No se que.\n\n«Penso»\n';
  const review = {
    lines: text.split('\n'),
    paragraphs: [
      { line: 0, column: 0, changes: [change(6, 8, 'sé'), change(9, 12, 'qué', 'rejected')] },
      { line: 2, column: 0, changes: [change(1, 6, 'Pensó', 'pending')] }
    ]
  };
  assert.deepEqual(applyAcceptedToText(text, review), { text: '  —No sé que.\n\n«Penso»\n', applied: 1, discarded: 0 });
});

test('varios cambios en una línea y desplazamiento de una selección', () => {
  assert.equal(applyChanges('no se que', [change(3, 5, 'sé'), change(6, 9, 'qué'), change(9, 9, '.')]), 'no sé qué.');
  assert.equal(applyChanges('Dijo: no se', [change(3, 5, 'sé')], 6), 'Dijo: no sé');
});

test('descarta el párrafo editado mientras se corregía', () => {
  const review = { lines: ['uno', 'dos'], paragraphs: [
    { line: 0, column: 0, changes: [change(0, 3, 'UNO')] },
    { line: 1, column: 0, changes: [change(0, 3, 'DOS')] }
  ] };
  assert.deepEqual(applyAcceptedToText('uno más\ndos', review), { text: 'uno más\nDOS', applied: 1, discarded: 1 });
});

test('localiza las líneas aunque se añadan o quiten otras', () => {
  const original = ['a', 'b', 'c'];
  assert.equal(locateLine(original, ['a', 'nueva', 'b', 'c'], 0), 0);
  assert.equal(locateLine(original, ['a', 'nueva', 'b', 'c'], 2), 3);
  assert.equal(locateLine(original, ['a', 'c'], 1), -1);
  assert.equal(locateLine(original, ['a', 'c'], 2), 1);
});

test('«Aceptar todo» deja fuera sospechosos, errores y rechazados', () => {
  const p = [
    { reasons: [], changes: [change(0, 1, 'x', 'pending'), change(2, 3, 'y', 'rejected')] },
    { reasons: ['Cambia el número de palabras'], changes: [change(0, 1, 'x', 'pending')] },
    { error: 'fallo', changes: [] }
  ];
  acceptAllReliable(p);
  assert.deepEqual(p.flatMap(q => q.changes.map(c => c.status)), ['accepted', 'rejected', 'pending']);
});
