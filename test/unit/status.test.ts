import assert from 'assert';
import Cache from 'fetch-json-cache';
import fs from 'fs';
import { safeRm } from 'fs-remove-compat';
import http from 'http';
import path from 'path';
import url from 'url';

const __dirname = path.dirname(typeof __filename !== 'undefined' ? __filename : url.fileURLToPath(import.meta.url));
const TMP_DIR = path.join(__dirname, '..', '..', '.tmp');

const XML_ERROR = '<?xml version="1.0"?><Error><Code>ServiceUnavailable</Code></Error>';

// node 0.x fetches through a blocking child process, so it cannot answer a server hosted in its own process
const major = +process.versions.node.split('.')[0];
(major === 0 ? describe.skip : describe)('endpoint status', () => {
  let server: http.Server;
  let endpoint: string;
  let status: number;
  let body: string;

  beforeEach((cb) => {
    status = 200;
    body = JSON.stringify({ value: 'good' });
    safeRm(TMP_DIR, () => {
      server = http.createServer((_req, res) => {
        res.writeHead(status, { 'content-type': status === 200 ? 'application/json' : 'application/xml' });
        res.end(body);
      });
      server.listen(0, '127.0.0.1', () => {
        endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}/data`;
        cb();
      });
    });
  });
  afterEach((cb) => server.close(() => cb()));

  function cacheFiles(): string[] {
    return fs.existsSync(TMP_DIR) ? fs.readdirSync(TMP_DIR).sort() : [];
  }

  it('503 with an XML body and no cache fails naming the url and status, and writes nothing', (done) => {
    status = 503;
    body = XML_ERROR;
    new Cache(TMP_DIR).get(endpoint, (err, json) => {
      assert.ok(err);
      assert.equal(err.message, `GET ${endpoint} returned 503`);
      assert.ok(!json);
      assert.deepEqual(cacheFiles(), []);
      done();
    });
  });

  it('503 with an existing cache returns the cached body and leaves the cache unchanged', (done) => {
    const cache = new Cache(TMP_DIR);
    cache.get<{ value: string }>(endpoint, (err, json) => {
      if (err) return done(err);
      assert.equal(json?.value, 'good');
      const file = path.join(TMP_DIR, cacheFiles()[0]);
      const before = fs.readFileSync(file, 'utf8');
      status = 503;
      body = XML_ERROR;
      cache.get<{ value: string }>(endpoint, (err, json) => {
        if (err) return done(err);
        assert.equal(json?.value, 'good');
        assert.equal(fs.readFileSync(file, 'utf8'), before);
        assert.equal(cacheFiles().length, 1);
        done();
      });
    });
  });

  it('force on a 503 still fails, naming the url and status', (done) => {
    const cache = new Cache(TMP_DIR);
    cache.get(endpoint, (err) => {
      if (err) return done(err);
      status = 503;
      body = XML_ERROR;
      cache.get(endpoint, { force: true }, (err) => {
        assert.ok(err);
        assert.equal(err.message, `GET ${endpoint} returned 503`);
        done();
      });
    });
  });

  it('200 updates the cache as before', (done) => {
    const cache = new Cache(TMP_DIR);
    cache.get<{ value: string }>(endpoint, (err, json) => {
      if (err) return done(err);
      assert.equal(json?.value, 'good');
      body = JSON.stringify({ value: 'newer' });
      cache.get<{ value: string }>(endpoint, { force: true }, (err, json) => {
        if (err) return done(err);
        assert.equal(json?.value, 'newer');
        assert.equal((cache.getSync(endpoint) as { value: string }).value, 'newer');
        done();
      });
    });
  });

  it('invalid JSON with 200 and no cache fails naming the url, and writes nothing', (done) => {
    body = '<html>not json</html>';
    new Cache(TMP_DIR).get(endpoint, (err, json) => {
      assert.ok(err);
      assert.ok(err.message.indexOf(`GET ${endpoint} returned 200`) === 0, err.message);
      assert.ok(!json);
      assert.deepEqual(cacheFiles(), []);
      done();
    });
  });

  it('invalid JSON with 200 and an existing cache returns the cached body', (done) => {
    const cache = new Cache(TMP_DIR);
    cache.get<{ value: string }>(endpoint, (err) => {
      if (err) return done(err);
      const file = path.join(TMP_DIR, cacheFiles()[0]);
      const before = fs.readFileSync(file, 'utf8');
      body = '<html>not json</html>';
      cache.get<{ value: string }>(endpoint, (err, json) => {
        if (err) return done(err);
        assert.equal(json?.value, 'good');
        assert.equal(fs.readFileSync(file, 'utf8'), before);
        done();
      });
    });
  });
});
