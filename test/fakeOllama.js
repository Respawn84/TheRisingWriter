// Servidor HTTP que imita /api/chat. `replies` son las respuestas en orden;
// la última se repite. Cada una: objeto (contenido JSON), string (contenido
// en bruto) o función (req, res) para controlar la respuesta entera.
const http = require('node:http');

async function fakeOllama(t, replies) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      requests.push(JSON.parse(raw));
      const reply = replies[Math.min(requests.length, replies.length) - 1];
      if (typeof reply === 'function') return reply(requests.at(-1), res);
      const content = typeof reply === 'string' ? reply : JSON.stringify(reply);
      res.end(JSON.stringify({ message: { content }, done_reason: 'stop' }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, requests };
}

module.exports = { fakeOllama };
