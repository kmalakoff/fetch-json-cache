import assert from 'assert';
import Cache from 'fetch-json-cache';
import { safeRm } from 'fs-remove-compat';
import path from 'path';
import url from 'url';

import { startServer, type TestServer } from '../lib/server.ts';

const __dirname = path.dirname(typeof __filename !== 'undefined' ? __filename : url.fileURLToPath(import.meta.url));
const TMP_DIR = path.join(__dirname, '..', '..', '.tmp', 'fallback');

const ROUTE = { headers: { 'content-type': 'application/json', etag: '"v1"' }, body: JSON.stringify({ value: 'cached' }) };

describe('fallback to the cached copy', () => {
  let server: TestServer | null;
  let endpoint: string;

  function listen(cb: (err?: Error) => void) {
    startServer({ '/data': ROUTE }, (err, started) => {
      if (err || !started) return cb(err || new Error('no server'));
      server = started;
      endpoint = started.url('/data');
      cb();
    });
  }
  function close(cb: () => void) {
    if (!server) return cb();
    const closing = server;
    server = null;
    closing.stop(cb);
  }

  beforeEach((cb) => {
    safeRm(TMP_DIR, () => listen(cb));
  });
  afterEach((cb) => close(cb));

  it('server down (ECONNREFUSED) returns the cached body', (done) => {
    const cache = new Cache(TMP_DIR);
    cache.get<{ value: string }>(endpoint, (err, json) => {
      if (err) return done(err);
      assert.equal(json?.value, 'cached');
      close(() => {
        cache.get<{ value: string }>(endpoint, (err, json) => {
          if (err) return done(err);
          assert.equal(json?.value, 'cached');
          listen(done); // afterEach closes a live server
        });
      });
    });
  });

  it('server hanging past the timeout returns the cached body', (done) => {
    const cache = new Cache(TMP_DIR);
    cache.get<{ value: string }>(endpoint, (err, json) => {
      if (err) return done(err);
      assert.equal(json?.value, 'cached');
      server?.set('/data', { ...ROUTE, hangHead: true }); // never answer the freshness check
      cache.get<{ value: string }>(endpoint, (err, json) => {
        if (err) return done(err);
        assert.equal(json?.value, 'cached');
        done();
      });
    });
  });

  it('no cache and server down fails', (done) => {
    const cache = new Cache(TMP_DIR);
    close(() => {
      cache.get(endpoint, (err, json) => {
        assert.ok(err);
        assert.ok(!json);
        listen(done);
      });
    });
  });
});
