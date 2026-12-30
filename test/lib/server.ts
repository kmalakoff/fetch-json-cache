import { spawn } from 'child_process';
import fs from 'fs';
import { safeRm } from 'fs-remove-compat';
import mkdirp from 'mkdirp-classic';
import path from 'path';
import url from 'url';

const __dirname = path.dirname(typeof __filename !== 'undefined' ? __filename : url.fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'server.cjs');
const SCRATCH = path.join(__dirname, '..', '..', '.tmp', 'server');

export interface Reply {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  bodyBase64?: string;
  // send this many bytes of the body, which the headers promise in full, then drop the socket
  cutAfter?: number;
  redirect?: string;
  hangHead?: boolean;
  uniqueEtag?: boolean;
  // answer with the request's Authorization header as the x-authorization header
  echoAuthorization?: boolean;
}

// a list answers its nth request with its nth reply, repeating the last
export type Route = Reply | Reply[];

// keyed by path; '*' answers every other path
export type Routes = Record<string, Route>;

export interface TestServer {
  port: number;
  url(pathname: string): string;
  set(pathname: string, route: Route): void;
  requests(): number;
  stop(callback: () => void): void;
}

let counter = 0;

// The server runs in a separate process on every Node version: Node 0.x fetches through a blocking child, which a server in the test's own process could never answer.
export function startServer(initial: Routes, callback: (err: Error | null, server?: TestServer) => void): void {
  const dir = path.join(SCRATCH, `${process.pid}-${++counter}`);
  const file = path.join(dir, 'routes.json');
  const routes: Routes = { ...initial };

  function write() {
    fs.writeFileSync(`${file}.next`, JSON.stringify(routes), 'utf8');
    fs.renameSync(`${file}.next`, file);
  }
  mkdirp.sync(dir);
  write();

  const child = spawn(process.execPath, [SCRIPT, file], { stdio: ['ignore', 'pipe', 2] });
  let closed = false;
  let announced = false;
  let output = '';
  let onClosed: (() => void) | null = null;

  function remove(cb: () => void) {
    safeRm(dir, () => cb());
  }
  child.on('close', () => {
    closed = true;
    if (onClosed) onClosed();
    if (announced) return;
    announced = true;
    remove(() => callback(new Error('test server exited before listening')));
  });
  child.stdout?.on('data', (chunk: Buffer | string) => {
    if (announced) return;
    output += chunk;
    const end = output.indexOf('\n');
    if (end < 0) return;
    announced = true;
    const port = +output.slice(0, end);
    callback(null, {
      port,
      url: (pathname) => `http://127.0.0.1:${port}${pathname}`,
      set(pathname, route) {
        routes[pathname] = route;
        write();
      },
      requests() {
        const log = `${file}.log`;
        return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').length - 1 : 0;
      },
      stop(cb) {
        if (closed) return remove(cb);
        onClosed = () => remove(cb);
        child.kill();
      },
    });
  });
}
