// Author: Ethan. HTTP actions must reach a destination that is given by host name.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execute } from '../../dist/executor.js';

const policy = (allowPrivate) => ({ network: { allow: [], deny: [], allowPrivate } });
const action = (url) => ({
  category: 'http',
  operation: 'request',
  parameters: { url, method: 'POST', body: 'hello' },
});

test('HTTP action reaches a host name through the checked address', async () => {
  const hosts = [];
  const listener = http.createServer((req, res) => {
    hosts.push(req.headers.host);
    req.pipe(res);
  });
  // Bind through the same name, so the listener and the action use the same loopback family.
  await new Promise((resolve) => listener.listen(0, 'localhost', resolve));
  const { port } = listener.address();
  try {
    const signal = AbortSignal.timeout(5000);
    const url = `http://localhost:${port}/`;
    assert.deepEqual(await execute(action(url), policy(true), '', signal), {
      status: 200,
      body: 'hello',
    });
    assert.deepEqual(hosts, [`localhost:${port}`]);
    await assert.rejects(execute(action(url), policy(false), '', signal), /address denied/);
    assert.equal(hosts.length, 1, 'a denied private address must receive no request');
  } finally {
    listener.close();
  }
});
