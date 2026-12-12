// Author: Ethan. Desktop notifications must name the request without leaking its payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fixture } from './fixture.mjs';
import { noticeSummary, pendingNotice, displayName } from '../../dist/notifications.js';

const base = {
  id: 'r1',
  agentId: 'agent',
  createdAt: '2026-12-07T00:00:00.000Z',
  expiresAt: '2026-12-07T01:00:00.000Z',
};

test('notice summaries use fixed labels and only a name, executable or host', () => {
  assert.equal(
    noticeSummary({
      ...base,
      category: 'filesystem',
      operation: 'write',
      path: '/Users/me/work/secret-plans/notes.txt',
    }),
    'Write file notes.txt',
  );
  assert.equal(
    noticeSummary({ ...base, category: 'filesystem', operation: 'read', path: '/w/dir/' }),
    'Read file dir',
  );
  assert.equal(
    noticeSummary({ ...base, category: 'shell', operation: 'run', executable: '/usr/bin/git' }),
    'Run command git',
  );
  const http = noticeSummary({
    ...base,
    category: 'http',
    operation: 'request',
    method: 'POST',
    url: 'https://user:hunter2@api.example.com:8443/v1/charge?token=SECRET#frag',
  });
  assert.equal(http, 'HTTP POST to api.example.com');
  assert.equal(
    noticeSummary({ ...base, category: 'http', operation: 'request', url: 'not a url' }),
    'HTTP GET request',
  );
  assert.equal(
    noticeSummary({ ...base, category: 'subagent', operation: 'launch', runner: 'codex' }),
    'Launch subagent codex',
  );
  assert.equal(
    noticeSummary({ ...base, category: 'filesystem', operation: 'write' }),
    'Write file',
  );
});

test('names cannot add lines, reorder text or grow without bound', () => {
  const hostile = 'a\nb\r‮evil⁦​name x\tz';
  assert.equal(displayName(hostile), 'a b evilname x z');
  const long = displayName('x'.repeat(500));
  assert.equal(Array.from(long).length, 60);
  assert.ok(long.endsWith('…'));
  const summary = noticeSummary({
    ...base,
    category: 'filesystem',
    operation: 'write',
    path: '/w/' + 'é'.repeat(300) + '\nfake line',
  });
  assert.ok(!/[\n\r]/.test(summary));
  assert.ok(Array.from(summary).length <= 'Write file '.length + 60);
  assert.equal(
    pendingNotice({ ...base, category: 'shell', operation: 'run' }, '/a/b/proj/').workspace,
    'proj',
  );
});

test('pending notifications endpoint is human-only and never returns payloads or tokens', async () => {
  const f = await fixture();
  try {
    const s = await f.start();
    const secret = 'SECRET-CONTENT-7f3a';
    const pending = f.action('notify-pending', {
      parameters: { path: path.join(f.workspace, 'target'), content: secret },
    });
    assert.equal((await s.api('/requests', pending, 'agent')).status, 201);
    const other = f.action('notify-denied');
    await s.api('/requests', other, 'agent');
    assert.equal((await s.api('/requests/notify-denied/deny', {})).status, 200);

    const agentView = await s.api('/notifications/pending', undefined, 'agent');
    assert.equal(agentView.status, 400);
    assert.match(agentView.body.error, /Human authorization required/);

    const result = await s.api('/notifications/pending');
    assert.equal(result.status, 200);
    assert.deepEqual(
      result.body.map((n) => ({ ...n, createdAt: undefined, expiresAt: undefined })),
      [
        {
          id: 'notify-pending',
          agentId: 'agent',
          summary: 'Write file target',
          workspace: 'workspace',
          createdAt: undefined,
          expiresAt: undefined,
        },
      ],
    );
    assert.deepEqual(Object.keys(result.body[0]).sort(), [
      'agentId',
      'createdAt',
      'expiresAt',
      'id',
      'summary',
      'workspace',
    ]);
    const full = (await s.api('/requests/notify-pending')).body;
    const raw = JSON.stringify(result.body);
    assert.ok(!raw.includes(secret), 'content leaked');
    assert.ok(!raw.includes(full.approvalToken), 'approval token leaked');
    assert.ok(!raw.includes(f.workspace), 'full workspace path leaked');

    assert.equal(
      (await s.api('/requests/notify-pending/approve', { token: full.approvalToken })).status,
      200,
    );
    assert.deepEqual((await s.api('/notifications/pending')).body, []);
  } finally {
    await f.cleanup();
  }
});
