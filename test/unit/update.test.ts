import assert from 'assert';
import { spawn } from 'child_process';
import Cache from 'fetch-json-cache';
import fs from 'fs';
import { safeRm } from 'fs-remove-compat';
import path from 'path';
import url from 'url';

import { defer, mkdirRecursive } from '../lib/compat.ts';
import { startServer, type TestServer } from '../lib/server.ts';

const __dirname = path.dirname(typeof __filename !== 'undefined' ? __filename : url.fileURLToPath(import.meta.url));
const TMP_DIR = path.join(__dirname, '..', '..', '.tmp', 'update');
const CHILD = path.join(__dirname, '..', 'lib', 'update-child.cjs');
const ROOT = path.join(__dirname, '..', '..');

const PAYLOAD = JSON.stringify({ list: new Array(2000).join('x').split('') });

describe('update', () => {
  let server: TestServer;
  let endpoint: string;

  beforeEach((cb) => {
    safeRm(TMP_DIR, () => {
      startServer({ '/data': { headers: { 'content-type': 'application/json' }, body: PAYLOAD, uniqueEtag: true } }, (err, started) => {
        if (err || !started) return cb(err || new Error('no server'));
        server = started;
        endpoint = started.url('/data');
        cb();
      });
    });
  });
  afterEach((cb) => server.stop(cb));

  it('two processes updating the same endpoint never leave the file missing or partial for a reader', (done) => {
    const cache = new Cache(TMP_DIR);
    const file = path.join(TMP_DIR, `${cache.options.hash?.(endpoint)}.json`);
    let running = 2;
    let seen = false;
    let reads = 0;
    let failure: Error | null = null;
    let stopped = false;

    function read() {
      if (stopped) return;
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(parsed.body.list.length, 1999);
        seen = true;
        reads++;
      } catch (err) {
        // before the first write there is no file yet; after it, a missing or partial file is the failure
        if (seen) {
          failure = err as Error;
          stopped = true;
          return;
        }
      }
      defer(read);
    }
    read();

    function onExit(code: number | null) {
      assert.equal(code, 0);
      if (--running) return;
      stopped = true;
      if (failure) return done(failure);
      assert.ok(reads > 0);
      done();
    }
    for (let i = 0; i < 2; i++) {
      const child = spawn(process.execPath, [CHILD, TMP_DIR, endpoint, '40'], { cwd: ROOT, stdio: 'inherit' });
      child.on('close', onExit);
    }
  });

  it('a plain file at the cache folder fails with ENOTDIR naming the file and sends no request', (done) => {
    mkdirRecursive(TMP_DIR);
    const blocker = path.join(TMP_DIR, 'blocker');
    fs.writeFileSync(blocker, 'keep');
    new Cache(blocker).get(endpoint, (err) => {
      assert.ok(err);
      assert.equal((err as NodeJS.ErrnoException).code, 'ENOTDIR');
      assert.equal((err as NodeJS.ErrnoException).syscall, 'mkdir');
      assert.equal((err as NodeJS.ErrnoException).path, blocker);
      assert.ok(err.message.indexOf(blocker) >= 0);
      assert.equal(server.requests(), 0);
      assert.equal(fs.readFileSync(blocker, 'utf8'), 'keep');
      done();
    });
  });

  it('a plain file at the parent of the cache folder fails with ENOTDIR naming the parent and sends no request', (done) => {
    mkdirRecursive(TMP_DIR);
    const blocker = path.join(TMP_DIR, 'blocker');
    fs.writeFileSync(blocker, 'keep');
    new Cache(path.join(blocker, 'cache')).get(endpoint, (err) => {
      assert.ok(err);
      assert.equal((err as NodeJS.ErrnoException).code, 'ENOTDIR');
      assert.equal((err as NodeJS.ErrnoException).syscall, 'mkdir');
      assert.equal((err as NodeJS.ErrnoException).path, blocker);
      assert.ok(err.message.indexOf(blocker) >= 0);
      assert.equal(server.requests(), 0);
      assert.equal(fs.readFileSync(blocker, 'utf8'), 'keep');
      done();
    });
  });

  it('a dangling symlink at the cache folder returns the original error and sends no request', (done) => {
    mkdirRecursive(TMP_DIR);
    const link = path.join(TMP_DIR, 'dangling');
    fs.symlinkSync(path.join(TMP_DIR, 'missing-target'), link, process.platform === 'win32' ? 'junction' : 'file');
    new Cache(link).get(endpoint, (err) => {
      assert.ok(err);
      assert.equal((err as NodeJS.ErrnoException).path, link);
      assert.equal((err as { cause?: Error }).cause, undefined);
      assert.equal(err.message.indexOf(' is a file, so the cache folder'), -1);
      assert.equal(server.requests(), 0);
      done();
    });
  });
});
