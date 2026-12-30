// Test HTTP server run in its own process, so a Node 0.x client that fetches through a blocking child process can be answered.
// usage: node server.cjs <settingsFile>; prints the port it listens on as one line. Routes are re-read on every request, and each request is logged to <settingsFile>.log.
var http = require('http');
var fs = require('fs');
var settingsFile = process.argv[2];
var counts = {};

// Buffer.from was added in Node 4.5.0, use new Buffer for older versions
function bufferFrom(data, encoding) {
  if (typeof Buffer.from === 'function') {
    try {
      return Buffer.from(data, encoding);
    } catch (_err) {
      // Buffer.from(string) throws in Node 4.x for some cases, fall through
    }
  }
  return new Buffer(data, encoding);
}

var server = http.createServer(function (req, res) {
  var routes = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  var pathname = req.url.split('?')[0];
  var key = routes[pathname] ? pathname : '*';
  var route = routes[key] || {};
  var index = counts[key] || 0;
  counts[key] = index + 1;
  fs.appendFileSync(settingsFile + '.log', req.method + ' ' + pathname + '\n');

  var reply = Array.isArray(route) ? route[Math.min(index, route.length - 1)] : route;
  if (reply.hangHead && req.method === 'HEAD') return;
  var headers = {};
  for (var name in reply.headers) headers[name] = reply.headers[name];
  if (reply.echoAuthorization) headers['x-authorization'] = req.headers.authorization || '';
  if (reply.uniqueEtag) headers.etag = '"' + Date.now() + '"';
  if (reply.redirect) headers.Location = 'http://127.0.0.1:' + server.address().port + reply.redirect;
  var body = reply.bodyBase64 ? bufferFrom(reply.bodyBase64, 'base64') : bufferFrom(reply.body || '', 'utf8');

  if (reply.cutAfter !== undefined) {
    // promise the whole body, send part of it, then drop the socket
    headers['Content-Length'] = body.length;
    res.writeHead(reply.status || 200, headers);
    return res.write(body.slice(0, reply.cutAfter), function () {
      req.socket.destroy();
    });
  }
  res.writeHead(reply.status || (reply.redirect ? 302 : 200), headers);
  res.end(req.method === 'HEAD' ? undefined : body);
});

server.listen(0, '127.0.0.1', function () {
  process.stdout.write(server.address().port + '\n');
});
