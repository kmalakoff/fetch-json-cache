import assert from 'assert';
import Cache from 'fetch-json-cache';
import fs from 'fs';
import { safeRm } from 'fs-remove-compat';
import path from 'path';
import url from 'url';

import { startServer, type TestServer } from '../lib/server.ts';

const __dirname = path.dirname(typeof __filename !== 'undefined' ? __filename : url.fileURLToPath(import.meta.url));
const TMP_DIR = path.join(__dirname, '..', '..', '.tmp', 'status');

const XML_ERROR = '<?xml version="1.0"?><Error><Code>ServiceUnavailable</Code></Error>';

function respond(status: number, body: string) {
  return { status, headers: { 'content-type': status === 200 ? 'application/json' : 'application/xml' }, body };
}

describe('endpoint status', () => {
  let server: TestServer;
  let endpoint: string;

  beforeEach((cb) => {
    safeRm(TMP_DIR, () => {
      startServer({ '/data': respond(200, JSON.stringify({ value: 'good' })) }, (err, started) => {
        if (err || !started) return cb(err || new Error('no server'));
        server = started;
        endpoint = started.url('/data');
        cb();
      });
    });
  });
  afterEach((cb) => server.stop(cb));

  function cacheFiles(): string[] {
    return fs.existsSync(TMP_DIR) ? fs.readdirSync(TMP_DIR).sort() : [];
  }

  it('503 with an XML body and no cache fails naming the url and status, and writes nothing', (done) => {
    server.set('/data', respond(503, XML_ERROR));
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
      server.set('/data', respond(503, XML_ERROR));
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
      server.set('/data', respond(503, XML_ERROR));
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
      server.set('/data', respond(200, JSON.stringify({ value: 'newer' })));
      cache.get<{ value: string }>(endpoint, { force: true }, (err, json) => {
        if (err) return done(err);
        assert.equal(json?.value, 'newer');
        assert.equal((cache.getSync(endpoint) as { value: string }).value, 'newer');
        done();
      });
    });
  });

  it('invalid JSON with 200 and no cache fails naming the url, and writes nothing', (done) => {
    server.set('/data', respond(200, '<html>not json</html>'));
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
      server.set('/data', respond(200, '<html>not json</html>'));
      cache.get<{ value: string }>(endpoint, (err, json) => {
        if (err) return done(err);
        assert.equal(json?.value, 'good');
        assert.equal(fs.readFileSync(file, 'utf8'), before);
        done();
      });
    });
  });
});
