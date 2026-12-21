// Author: Ethan. Desktop notifications must name the request without leaking its payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, until } from './fixture.mjs';
import {
  noticeSummary,
  pendingNotice,
  displayName,
  quickApprovable,
} from '../../dist/notifications.js';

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
          quickApprove: false,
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
      'quickApprove',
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

test('only a fully identified free read of a plain top-level file is quick', () => {
  const quick = {
    ...base,
    category: 'filesystem',
    operation: 'read',
    path: '/w/project/notes.txt',
    parameterKeys: 'path',
    requestedPermissions: '["filesystem:read"]',
    hasCost: 0,
  };
  const check = (extra, workspace = '/w/project') =>
    quickApprovable({ ...quick, ...extra }, workspace);
  assert.equal(check({}), true);
  assert.equal(check({ requestedPermissions: '[]' }), true);
  for (const extra of [
    { operation: 'write' },
    { category: 'shell', operation: 'run' },
    { category: 'http', operation: 'request' },
    { category: 'subagent', operation: 'launch' },
    { path: null },
    { path: '/w/project' },
    { path: '/w/project/secrets/notes.txt' },
    { path: '/w/other/notes.txt' },
    { path: '/w/project-evil/notes.txt' },
    { path: '/w/project//notes.txt' },
    { path: '/w/project/./notes.txt' },
    { path: '/w/project/sub/../notes.txt' },
    { path: '/w/project/notes.txt/' },
    { path: '/w/project/.env' },
    { path: '/w/project/n\u043etes.txt' },
    { path: '/w/project/a\u202Etxt.exe' },
    { path: '/w/project/two  spaces' },
    { path: '/w/project/line\nbreak' },
    { path: '/w/project/' + 'x'.repeat(61) },
    { agentId: 'a'.repeat(61) },
    { id: 'a..b' },
    { parameterKeys: 'path,content' },
    { parameterKeys: null },
    { requestedPermissions: '["filesystem:read","filesystem:write"]' },
    { requestedPermissions: 'not json' },
    { requestedPermissions: null },
    { hasCost: 1 },
    { hasCost: undefined },
  ])
    assert.equal(check(extra), false, JSON.stringify(extra));
  assert.equal(check({ path: '/w/a\nb/notes.txt' }, '/w/a\nb'), false);
  assert.equal(check({ path: '/notes.txt' }, '/'), false);
});

test('notification approval keeps the one-time token, human and pending checks', async () => {
  const f = await fixture();
  try {
    const s = await f.start();
    const read = (id, extra = {}) =>
      f.action(id, {
        operation: 'read',
        parameters: { path: path.join(f.workspace, 'target') },
        requestedPermissions: ['filesystem:read'],
        ...extra,
      });
    await s.api('/requests', read('quick'), 'agent');
    await s.api('/requests', read('other'), 'agent');
    assert.deepEqual(
      (await s.api('/notifications/pending')).body.map((n) => [n.id, n.summary, n.quickApprove]),
      [
        ['quick', 'Read file target', true],
        ['other', 'Read file target', true],
      ],
    );
    const token = async (id) => (await s.api('/requests/' + id)).body.approvalToken;
    const quick = await token('quick');
    const url = '/notifications/quick/approve';
    assert.equal((await s.api(url, { token: quick }, 'agent')).status, 400);
    for (const body of [
      {},
      { token: '0'.repeat(64) },
      { token: await token('other') },
      { token: quick, force: true },
    ])
      assert.equal((await s.api(url, body)).status, 400);
    assert.equal((await s.api('/requests/quick')).body.state, 'PENDING_APPROVAL');
    assert.equal((await s.api(url, { token: quick })).status, 200);
    assert.equal((await s.api(url, { token: quick })).status, 400, 'replayed token');
    await until(async () => (await s.api('/requests/quick')).body.state === 'COMPLETED');
    const audit = (await s.api('/audit')).body.filter((e) => e.requestId === 'quick');
    assert.equal(audit.filter((e) => e.state === 'EXECUTING').length, 1);
    assert.match(audit.find((e) => e.state === 'APPROVED').reason, /from a notification/);

    // A policy change after submission still invalidates the approval.
    const other = await token('other');
    await s.api('/policy', { yaml: JSON.stringify(f.policy) });
    const stale = await s.api('/notifications/other/approve', { token: other });
    assert.equal(stale.status, 400);
    assert.match(stale.body.error, /Policy changed/);
    assert.equal((await s.api('/requests/other')).body.state, 'DENIED');
  } finally {
    await f.cleanup();
  }
});

test('consequential requests cannot be approved through the notification endpoint', async () => {
  const f = await fixture();
  try {
    fs.mkdirSync(path.join(f.workspace, 'private'));
    fs.writeFileSync(path.join(f.workspace, 'private', 'target'), 'nested');
    f.policy.commands = [{ executable: '/usr/bin/touch', args: ['marker'] }];
    f.policy.network.allow = ['http://127.0.0.1:9'];
    f.policy.network.allowPrivate = true;
    fs.writeFileSync(f.policyFile, JSON.stringify(f.policy));
    const s = await f.start();
    const nested = path.join(f.workspace, 'private', 'target');
    const actions = [
      f.action('write'),
      f.action('nested', {
        operation: 'read',
        parameters: { path: nested },
        resourceScope: nested,
      }),
      f.action('cost', {
        operation: 'read',
        parameters: { path: path.join(f.workspace, 'target') },
        maxCost: { currency: 'USD', amount: 1 },
      }),
      f.action('shell', {
        category: 'shell',
        operation: 'run',
        parameters: { executable: '/usr/bin/touch', args: ['marker'] },
        resourceScope: f.workspace,
      }),
      f.action('http', {
        category: 'http',
        operation: 'request',
        parameters: { url: 'http://127.0.0.1:9/?token=SECRET', method: 'GET' },
        resourceScope: 'http://127.0.0.1:9',
      }),
    ];
    for (const action of actions) {
      const { body } = await s.api('/requests', action, 'agent');
      assert.equal(body.state, 'PENDING_APPROVAL', action.id + ': ' + body.reason);
      const { approvalToken } = (await s.api('/requests/' + action.id)).body;
      const refused = await s.api(`/notifications/${action.id}/approve`, { token: approvalToken });
      assert.equal(refused.status, 403, action.id);
      const after = (await s.api('/requests/' + action.id)).body;
      assert.equal(after.state, 'PENDING_APPROVAL');
      assert.equal(after.approvalToken, approvalToken, 'refusal must not consume the token');
    }
    const notices = await s.api('/notifications/pending');
    assert.equal(notices.body.length, actions.length);
    assert.ok(notices.body.every((n) => n.quickApprove === false));
    assert.ok(!/SECRET|marker|private/.test(JSON.stringify(notices.body)));
    assert.equal(fs.readFileSync(path.join(f.workspace, 'target'), 'utf8'), 'original');
    assert.equal(fs.existsSync(path.join(f.workspace, 'marker')), false);
    // The dashboard path still works, and rejecting needs no detail view.
    const { approvalToken } = (await s.api('/requests/write')).body;
    assert.equal((await s.api('/requests/write/approve', { token: approvalToken })).status, 200);
    assert.equal((await s.api('/requests/shell/deny', {})).body.state, 'DENIED');
  } finally {
    await f.cleanup();
  }
});
