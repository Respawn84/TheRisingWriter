const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeOllama } = require('./fakeOllama');
const { correctText, correctParagraph, convertQuotes, restoreQuotes, splitSpaces } = require('../ollama/correction');
const { findSuspicions, computeChanges } = require('../ollama/validation');
const { findSentence, cleanSynonyms, findSynonyms } = require('../ollama/synonyms');

const model = 'qwen3.5:9b';
const echo = (req, res) => res.end(JSON.stringify({
  message: { content: JSON.stringify({ texto: req.messages.at(-1).content }) }, done_reason: 'stop'
}));

// --- Cliente ---

test('la petición lleva los parámetros acordados', async t => {
  const { baseUrl, requests } = await fakeOllama(t, [{ texto: 'Hola.' }]);
  await correctParagraph('Hola.', { baseUrl, model });
  const r = requests[0];
  assert.equal(r.model, model);
  assert.equal(r.stream, false);
  assert.equal(r.think, false);
  assert.equal(r.keep_alive, '10m');
  assert.deepEqual(r.options, { temperature: 0, num_ctx: 8192 });
  assert.deepEqual(r.format.required, ['texto']);
  assert.equal(r.messages.length, 10); // sistema + 4 ejemplos × 2 + párrafo
});

test('JSON inválido: reintenta una vez y usa la segunda respuesta', async t => {
  const { baseUrl, requests } = await fakeOllama(t, ['Aquí tienes: Hola.', { texto: 'Hola.' }]);
  const r = await correctParagraph('Hola.', { baseUrl, model });
  assert.equal(r.success, true);
  assert.equal(requests.length, 2);
});

for (const [name, reply] of [
  ['texto libre', 'no soy JSON'], ['clave equivocada', { text: 'Hola.' }],
  ['tipo equivocado', { texto: 3 }], ['clave de más', { texto: 'Hola.', nota: 'x' }],
  ['texto vacío', { texto: ' ' }], ['null', 'null'], ['salto de línea añadido', { texto: 'Ho\nla.' }]
]) {
  test(`respuesta inválida dos veces (${name}): error sin tercer intento`, async t => {
    const { baseUrl, requests } = await fakeOllama(t, [reply]);
    const r = await correctParagraph('Hola.', { baseUrl, model });
    assert.equal(r.success, false);
    assert.equal(r.code, 'invalid');
    assert.equal(requests.length, 2);
  });
}

test('respuesta cortada: error aunque el JSON sea válido', async t => {
  const { baseUrl } = await fakeOllama(t, [(req, res) => res.end(JSON.stringify({
    message: { content: '{"texto":"Hola."}' }, done_reason: 'length'
  }))]);
  assert.equal((await correctParagraph('Hola.', { baseUrl, model })).code, 'truncated');
});

test('Ollama apagado: error claro y para en el primer párrafo', async () => {
  const r = await correctText('Uno.\nDos.', { baseUrl: 'http://127.0.0.1:1', model });
  assert.equal(r.code, 'offline');
  assert.match(r.error, /ollama serve/);
  assert.deepEqual(r.paragraphs, []);
});

test('modelo no instalado: indica cómo descargarlo', async t => {
  const { baseUrl } = await fakeOllama(t, [(req, res) => {
    res.statusCode = 404;
    res.end(JSON.stringify({ error: `model '${model}' not found` }));
  }]);
  const r = await correctText('Uno.', { baseUrl, model });
  assert.equal(r.code, 'model-missing');
  assert.match(r.error, /ollama pull qwen3\.5:9b/);
});

test('tiempo máximo agotado y cancelación', async t => {
  const { baseUrl } = await fakeOllama(t, [() => {}]);
  assert.equal((await correctParagraph('Uno.', { baseUrl, model, timeoutMs: 50 })).code, 'timeout');
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  assert.equal((await correctParagraph('Uno.', { baseUrl, model, signal: controller.signal })).code, 'cancelled');
});

test('al cancelar a medias se conserva lo ya corregido', async t => {
  const { baseUrl } = await fakeOllama(t, [{ texto: 'Uno.' }, () => {}]);
  const controller = new AbortController();
  const r = await correctText('Uno.\nDos.', { baseUrl, model, signal: controller.signal }, {
    onProgress: p => { if (p.current === 2) setTimeout(() => controller.abort(), 50); }
  });
  assert.equal(r.code, 'cancelled');
  assert.deepEqual(r.paragraphs.map(p => p.corrected), ['Uno.']);
  assert.equal(r.total, 2);
});

// --- Comillas ---

test('comillas rectas: ida y vuelta', () => {
  const text = 'Leyó "uno" y "dos".';
  const q = convertQuotes(text);
  assert.deepEqual(q, { text: 'Leyó “uno” y “dos”.', converted: true });
  assert.equal(restoreQuotes(q.text, q.converted), text);
});

test('comillas rectas: casos en que no se convierte', () => {
  for (const text of ['Leyó "uno.', 'Un “cartel” y "otro".', 'Solo ” y "a".', 'Sin comillas.']) {
    assert.deepEqual(convertQuotes(text), { text, converted: false });
    assert.equal(restoreQuotes(text, false), text);
  }
});

test('el modelo recibe comillas tipográficas y el resultado vuelve con rectas', async t => {
  const { baseUrl, requests } = await fakeOllama(t, [{ texto: 'Decía “no pasar”.' }]);
  const r = await correctParagraph('Decia "no pasar".', { baseUrl, model });
  assert.equal(requests[0].messages.at(-1).content, 'Decia “no pasar”.');
  assert.equal(r.corrected, 'Decía "no pasar".');
  assert.deepEqual(r.reasons, []);
});

// --- Sospechosos ---

test('no es sospechoso: tildes, mayúsculas, puntuación y erratas pequeñas', () => {
  assert.deepEqual(findSuspicions('—No se que haces aqui', '—No sé qué haces aquí.'), []);
  assert.deepEqual(findSuspicions('ana llego,cansada', 'Ana llegó, cansada'), []);
  assert.deepEqual(findSuspicions('El cabayo corria', 'El caballo corría'), []);
});

test('sospechoso: palabra añadida, quitada y sustituida', () => {
  assert.equal(findSuspicions('La noche era negra', 'La noche era muy negra').length, 1);
  assert.equal(findSuspicions('Era negra, negra y larga', 'Era negra y larga').length, 1);
  assert.equal(findSuspicions('La casa vieja', 'La casa antigua').length, 1);
});

test('sospechoso: cambia el número de signos', () => {
  for (const [a, b] of [['«Hola»', '"Hola"'], ['—Hola', 'Hola'], ['«Hola»', '«Hola'], ['"Hola"', 'Hola'], ['“Hola”', 'Hola']]) {
    assert.ok(findSuspicions(a, b).length > 0, `${a} → ${b}`);
  }
});

test('las diferencias reconstruyen el texto corregido', () => {
  for (const [a, b] of [
    ['—No se que haces aqui —dijo Ana.', '—No sé qué haces aquí —dijo Ana.'],
    ['Hola', 'Hola.'], ['a  b', 'a b'], ['', 'x'], ['igual', 'igual'], ['uno dos tres', 'dos tres cuatro']
  ]) {
    let out = '';
    let pos = 0;
    for (const c of computeChanges(a, b)) {
      assert.equal(a.slice(c.start, c.end), c.original);
      out += a.slice(pos, c.start) + c.replacement;
      pos = c.end;
    }
    assert.equal(out + a.slice(pos), b);
  }
  assert.equal(computeChanges('no se que', 'no sé qué').length, 2);
});

// --- Conservación ---

test('no se envían párrafos vacíos y se conserva todo si no hay cambios', async t => {
  const { baseUrl, requests } = await fakeOllama(t, [echo]);
  const text = '\n  «Pienso», penso.  \n\n   \n\t—Hola —dijo.\n';
  const progress = [];
  const r = await correctText(text, { baseUrl, model }, { onProgress: p => progress.push(p.current) });
  assert.deepEqual(requests.map(q => q.messages.at(-1).content), ['«Pienso», penso.', '—Hola —dijo.']);
  assert.deepEqual(r.paragraphs.map(p => p.line), [1, 4]);
  assert.deepEqual(r.paragraphs.map(p => p.corrected), ['  «Pienso», penso.  ', '\t—Hola —dijo.']);
  assert.ok(r.paragraphs.every(p => p.changes.length === 0 && p.reasons.length === 0));
  assert.deepEqual(progress, [1, 2]);
});

test('los espacios que añada el modelo se descartan', async t => {
  const { baseUrl } = await fakeOllama(t, [{ texto: ' —Sí. ' }]);
  assert.equal((await correctParagraph('  —Si.', { baseUrl, model })).corrected, '  —Sí.');
  assert.deepEqual(splitSpaces('  a b '), { lead: '  ', body: 'a b', trail: ' ' });
});

test('un párrafo inválido no detiene los demás', async t => {
  const { baseUrl } = await fakeOllama(t, ['mal', 'mal', { texto: 'Dos.' }]);
  const notified = [];
  const r = await correctText('Uno.\nDos.', { baseUrl, model }, { onParagraph: p => notified.push(p) });
  assert.equal(r.success, true);
  assert.deepEqual(notified, r.paragraphs); // se avisa de cada uno, también del fallido
  assert.ok(r.paragraphs[0].error);
  assert.equal(r.paragraphs[0].changes, undefined);
  assert.equal(r.paragraphs[1].corrected, 'Dos.');
});

// --- Sinónimos ---

test('sinónimos: mensaje enviado y limpieza de la lista', async t => {
  const { baseUrl, requests } = await fakeOllama(t, [{ sinonimos: ['asiento', ' Asiento', '', 'Banco', 'escaño'] }]);
  const r = await findSynonyms({ word: 'banco', sentence: 'Se sentó en el banco del parque.' }, { baseUrl, model });
  assert.equal(requests[0].messages.at(-1).content, 'Palabra: banco\nFrase: Se sentó en el banco del parque.');
  assert.deepEqual(r.synonyms, ['asiento', 'escaño']);
  assert.deepEqual(cleanSynonyms(['banco', ''], 'banco'), []);
});

test('sinónimos: respuesta inválida o sin nada útil es un error', async t => {
  const bad = await fakeOllama(t, [{ sinonimos: 'asiento' }]);
  assert.equal((await findSynonyms({ word: 'a', sentence: 'a' }, { baseUrl: bad.baseUrl, model })).code, 'invalid');
  const same = await fakeOllama(t, [{ sinonimos: ['banco'] }]);
  assert.equal((await findSynonyms({ word: 'banco', sentence: 'x' }, { baseUrl: same.baseUrl, model })).code, 'empty');
});

test('sinónimos: frase que contiene la palabra', () => {
  const p = 'Llovía. Se sentó en el banco del parque. Luego se fue.';
  const i = p.indexOf('banco');
  assert.equal(findSentence(p, i, i + 5), 'Se sentó en el banco del parque.');
  assert.equal(findSentence('banco', 0, 5), 'banco');
});
