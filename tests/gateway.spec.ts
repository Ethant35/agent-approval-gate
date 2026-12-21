import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  realpathSync,
  symlinkSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { stringify } from 'yaml';
import type { Action, Policy } from '../src/contracts.js';
const repo = path.resolve('.'),
  cli = path.join(repo, 'dist/cli.js');
let root: string,
  workspace: string,
  data: string,
  url: string,
  human: string,
  agent: string,
  server: ChildProcess,
  policy: Policy;
const children: ChildProcess[] = [];
async function port() {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const p = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}
async function start(first = true) {
  const p = await port();
  url = `http://127.0.0.1:${p}`;
  if (first) writeFileSync(path.join(root, 'policy.yaml'), stringify(policy));
  server = spawn(
    process.execPath,
    [
      cli,
      'serve',
      '--data',
      data,
      '--port',
      String(p),
      ...(first ? ['--policy', path.join(root, 'policy.yaml')] : []),
    ],
    { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.push(server);
  let logs = '';
  server.stdout!.on('data', (b) => (logs += b));
  server.stderr!.on('data', (b) => (logs += b));
  await expect
    .poll(() => (logs.includes('"url"') ? true : server.exitCode !== null ? logs : false))
    .toBe(true);
  human = readFileSync(path.join(data, 'human.token'), 'utf8').trim();
  agent = readFileSync(path.join(data, 'agent.token'), 'utf8').trim();
}
async function stop() {
  if (server.exitCode !== null) return;
  server.kill('SIGTERM');
  await new Promise<void>((r) => server.once('exit', () => r()));
}
async function api(
  endpoint: string,
  body?: unknown,
  token = human,
  extra: Record<string, string> = {},
) {
  const r = await fetch(url + '/v1' + endpoint, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-AAG-Intent': token === human ? 'human' : 'agent',
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as any };
}
async function apply() {
  const r = await api('/policy', { yaml: stringify(policy) });
  expect(r.status).toBe(200);
}
function action(id: string, operation: 'read' | 'write' = 'write', file = 'target.txt'): Action {
  return {
    id,
    agentId: 'agent',
    sessionId: 'test-session',
    category: 'filesystem',
    operation,
    parameters: {
      path: path.join(workspace, file),
      ...(operation === 'write' ? { content: 'approved content' } : {}),
    },
    resourceScope: path.join(workspace, file),
    timestamp: new Date().toISOString(),
    requestedPermissions: [`filesystem:${operation}`],
    expectedResultFormat: 'json',
  };
}
async function submit(a: Action) {
  const r = await api('/requests', a, agent);
  expect(r.status).toBe(201);
  return r.body;
}
async function state(id: string, state: string) {
  await expect.poll(async () => (await api('/requests/' + id)).body.state).toBe(state);
  return (await api('/requests/' + id)).body;
}
async function approve(id: string) {
  const r = (await api('/requests/' + id)).body;
  return api('/requests/' + id + '/approve', { token: r.approvalToken });
}
async function connect(page: Page) {
  await page.goto(url);
  await page.getByLabel('Human token', { exact: true }).fill(human);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Action overview' })).toBeVisible();
}
function shell(id: string, args: string[], category: 'shell' | 'subagent' = 'shell'): Action {
  return {
    ...action(id),
    category,
    operation: category === 'shell' ? 'run' : 'launch',
    ...(category === 'subagent' ? { maxCost: { currency: 'USD', amount: 0 } } : {}),
    resourceScope: workspace,
    parameters: {
      executable: '/bin/sh',
      args,
      ...(category === 'subagent' ? { runner: 'local', childAgentId: 'child-' + id } : {}),
    },
  };
}
test.beforeEach(async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'aag-e2e-')));
  workspace = path.join(root, 'workspace');
  data = path.join(root, 'data');
  mkdirSync(workspace);
  mkdirSync(path.join(workspace, 'denied'));
  writeFileSync(path.join(workspace, 'target.txt'), 'before');
  writeFileSync(path.join(workspace, 'denied/secret'), 'secret');
  policy = {
    version: 1,
    default: 'approval',
    workspace,
    filesystem: { allow: [workspace], deny: [path.join(workspace, 'denied')] },
    commands: [],
    network: { allow: [], deny: [], allowPrivate: false },
    limits: { maxDurationMs: 10000, approvalTtlMs: 60000, subagentConcurrency: 1 },
    budgets: [{ sessionId: 'test-session', currency: 'USD', maximum: 100 }],
    rules: [{ id: 'read', category: 'filesystem', operation: 'read', effect: 'allow' }],
  };
  await start();
});
test.afterEach(async () => {
  await stop();
  for (const c of children)
    if (c.exitCode === null) {
      try {
        if (c.pid) process.kill(-c.pid, 'SIGKILL');
      } catch {
        c.kill('SIGKILL');
      }
      await new Promise<void>((r) => c.once('exit', () => r()));
    }
  children.length = 0;
  rmSync(root, { recursive: true, force: true });
});
test('AG-01 installation and real CLI startup', async () => {
  expect(execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' })).toContain(
    'aag serve',
  );
  const doctor = JSON.parse(execFileSync(process.execPath, [cli, 'doctor'], { encoding: 'utf8' }));
  expect(doctor.supportedNode).toBe(true);
  expect(doctor.nativeExecutor).toBe('dist/safe-fs');
  expect((await api('/policy')).body.policy.workspace).toBe(workspace);
});
test('AG-02 dashboard policies, history, keyboard and theme', async ({ page }) => {
  await connect(page);
  await expect(page.getByRole('heading', { name: 'Policy', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Audit history' })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Search actions').fill('saved-filter');
  await page.reload();
  await expect(page.getByLabel('Search actions')).toHaveValue('saved-filter');
  await page.keyboard.press('Tab');
});
test('AG-03 automatic allowed read and CLI submission', async () => {
  const a = action('read', 'read');
  const file = path.join(root, 'action.json');
  writeFileSync(file, JSON.stringify(a));
  const out = execFileSync(process.execPath, [cli, 'submit', '--file', file], {
    env: { ...process.env, AAG_URL: url, AAG_TOKEN: agent },
    encoding: 'utf8',
  });
  expect(JSON.parse(out).action.id).toBe('read');
  const r = await state('read', 'COMPLETED');
  expect(r.result.content).toBe('before');
});
test('AG-04 forbidden write does not execute', async () => {
  const a = action('forbidden', 'write', 'denied/secret');
  expect((await submit(a)).state).toBe('DENIED');
  expect(readFileSync(a.parameters.path!, 'utf8')).toBe('secret');
});
test('AG-05 pending approval blocks execution', async () => {
  expect((await submit(action('pending'))).state).toBe('PENDING_APPROVAL');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
  expect((await api('/requests/pending', undefined, agent)).body.approvalToken).toBeUndefined();
});
test('AG-06 real browser approval executes exactly once', async ({ page }) => {
  await submit(action('browser'));
  await connect(page);
  await page.screenshot({ path: test.info().outputPath('dashboard.png'), fullPage: true });
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close confirmation' })).toBeFocused();
  await expect(page.getByRole('dialog')).toContainText('approved content');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
  await page.getByRole('button', { name: 'Confirm approval', exact: true }).click();
  await state('browser', 'COMPLETED');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('approved content');
  const audit = (await api('/audit')).body;
  expect(
    audit.filter((r: any) => r.requestId === 'browser' && r.state === 'EXECUTING'),
  ).toHaveLength(1);
});
test('notification link opens and focuses the exact pending request', async ({ page }) => {
  await submit(action('notify-first'));
  await submit({ ...action('notify-second', 'write', 'other.txt') });
  await connect(page);
  // A saved search hides the request; opening it from a notification must still show it.
  await page.getByLabel('Search actions').fill('no-such-request');
  await page.evaluate(() => (window.location.hash = '#request-notify-second'));
  const card = page.locator('[data-request-id="notify-second"]');
  await expect(card).toBeFocused();
  await expect(card.locator('details.details')).toHaveAttribute('open', '');
  await expect(card).toContainText('other.txt');
  await expect(card).toContainText('approved content');
  await expect(page.getByLabel('Search actions')).toHaveValue('');
  // Opening it again (same hash) refocuses it.
  await page.getByLabel('Search actions').focus();
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
  await expect(card).toBeFocused();
  await page.evaluate(() => (window.location.hash = '#request-missing-request'));
  await expect(page.getByRole('status').filter({ hasText: 'missing-request' })).toContainText(
    'is not in the loaded list',
  );
  // Nothing was approved by opening the request.
  expect((await api('/requests/notify-second')).body.state).toBe('PENDING_APPROVAL');
  expect(existsSync(path.join(workspace, 'other.txt'))).toBe(false);
});
test('notification decisions update the dashboard and leave consequential requests for review', async ({
  page,
}) => {
  policy.rules = [];
  await apply();
  await submit(action('notify-read', 'read'));
  await submit(action('notify-write'));
  await submit(action('notify-reject', 'write', 'rejected.txt'));
  await connect(page);
  const card = (id: string) => page.locator(`[data-request-id="${id}"]`);
  const decide = async (id: string) =>
    api(`/notifications/${id}/approve`, {
      token: (await api('/requests/' + id)).body.approvalToken,
    });
  expect((await decide('notify-read')).status).toBe(200);
  await expect(card('notify-read').locator('.request-title-line')).toContainText('COMPLETED');
  expect((await decide('notify-write')).status).toBe(403);
  expect((await api('/requests/notify-reject/deny', {})).status).toBe(200);
  await expect(card('notify-reject').locator('.request-title-line')).toContainText('DENIED');
  await expect(card('notify-reject').getByRole('button', { name: 'Approve' })).toHaveCount(0);
  // Review opens the full detail view; the same one-time token still works there.
  await page.evaluate(() => (window.location.hash = '#request-notify-write'));
  await expect(card('notify-write')).toBeFocused();
  await card('notify-write').getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('approved content');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
  await page.getByRole('button', { name: 'Confirm approval', exact: true }).click();
  await state('notify-write', 'COMPLETED');
  expect(existsSync(path.join(workspace, 'rejected.txt'))).toBe(false);
});
test('always-allow rule is rehearsed, confirmed, exact and revocable in the dashboard', async ({
  page,
}) => {
  // The invisible character must be visible to the person who saves the rule.
  const exact = { ...action('rule-source') };
  exact.parameters = { ...exact.parameters, content: 'approved\u202e content' };
  await submit(exact);
  await connect(page);
  const card = page.locator('[data-request-id="rule-source"]');
  const rules = async () => (await api('/policy')).body.policy.rules.map((r: any) => r.effect);
  const trigger = card.getByRole('button', { name: 'Always allow…' });
  const dialog = page.getByRole('dialog', { name: 'Always allow this exact action?' });
  await trigger.click();
  await expect(dialog.getByRole('button', { name: 'Close without saving' })).toBeFocused();
  await expect(dialog).toContainText('approval now, allow with the rule');
  await expect(dialog).toContainText('approved\\u202e content');
  await expect(dialog).toContainText('Nothing is saved yet');
  await page.screenshot({ path: test.info().outputPath('always-allow.png') });
  const axe = async () =>
    expect(
      (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
        .violations,
    ).toEqual([]);
  await axe();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await rules()).toEqual(['allow']);

  // A policy change behind the open dialog blocks saving.
  await trigger.click();
  await apply();
  await expect(dialog.getByRole('alert')).toContainText('The policy changed');
  await expect(dialog.getByRole('button', { name: 'Save always-allow rule' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Go back' }).click();
  expect(await rules()).toEqual(['allow']);

  await page.setViewportSize({ width: 390, height: 600 });
  await trigger.click();
  await dialog.getByRole('button', { name: 'Save always-allow rule' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole('status')).toContainText('Rule saved');
  expect(await rules()).toEqual(['allow', 'allow']);
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
  const panel = page.getByRole('region', { name: 'Always-allow rules' });
  await panel.getByText('Exact action', { exact: true }).click();
  await expect(panel).toContainText('approved\\u202e content');
  await axe();
  // The new controls must fit a narrow window.
  expect(
    await page
      .locator('.request-card, .request-card *, .always-allow-rules, .always-allow-rules *')
      .evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().right > innerWidth).length),
  ).toBe(0);
  await page.screenshot({ path: test.info().outputPath('rules-narrow.png'), fullPage: true });

  await submit({ ...exact, id: 'rule-repeat' });
  await state('rule-repeat', 'COMPLETED');
  expect((await submit(action('rule-variant'))).state).toBe('PENDING_APPROVAL');
  await panel.getByRole('button', { name: /^Revoke rule/ }).click();
  await expect(panel.getByRole('status')).toContainText('Rule revoked');
  expect(await rules()).toEqual(['allow']);
  expect((await submit({ ...exact, id: 'rule-revoked' })).state).toBe('PENDING_APPROVAL');
});
test('AG-07 browser rejection', async ({ page }) => {
  await submit(action('reject'));
  await connect(page);
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm rejection', exact: true }).click();
  await state('reject', 'DENIED');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
});
test('AG-08 expired approval rejected', async () => {
  policy.limits.approvalTtlMs = 150;
  await apply();
  await submit(action('expire'));
  const token = (await api('/requests/expire')).body.approvalToken;
  await state('expire', 'EXPIRED');
  expect((await api('/requests/expire/approve', { token })).status).toBe(400);
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
});
test('AG-09 approval token replay rejected', async () => {
  await submit(action('replay'));
  const token = (await api('/requests/replay')).body.approvalToken;
  expect((await api('/requests/replay/approve', { token })).status).toBe(200);
  await state('replay', 'COMPLETED');
  expect((await api('/requests/replay/approve', { token })).status).toBe(400);
});
test('AG-10 immutable parameters and exact file identity', async () => {
  await submit(action('immutable'));
  const r = (await api('/requests/immutable')).body;
  expect(
    (
      await api('/requests/immutable/approve', {
        token: r.approvalToken,
        parameters: { path: '/etc/passwd' },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await api('/requests', {
        ...action('immutable'),
        parameters: { path: '/etc/passwd', content: 'bad' },
      })
    ).status,
  ).toBe(400);
  renameSync(path.join(workspace, 'target.txt'), path.join(workspace, 'original'));
  writeFileSync(path.join(workspace, 'target.txt'), 'replacement');
  await approve('immutable');
  await state('immutable', 'FAILED');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('replacement');
  expect(readFileSync(path.join(workspace, 'original'), 'utf8')).toBe('before');
});
test('AG-11 traversal, symlink and parent replacement', async () => {
  const outside = path.join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'victim'), 'safe');
  const traversal = action('traverse');
  traversal.parameters.path = workspace + '/../outside/victim';
  traversal.resourceScope = traversal.parameters.path;
  expect((await submit(traversal)).state).toBe('DENIED');
  symlinkSync(outside, path.join(workspace, 'link'));
  expect((await submit(action('symlink', 'write', 'link/victim'))).state).toBe('DENIED');
  mkdirSync(path.join(workspace, 'folder'));
  writeFileSync(path.join(workspace, 'folder/victim'), 'original');
  await submit(action('parent', 'write', 'folder/victim'));
  renameSync(path.join(workspace, 'folder'), path.join(workspace, 'old-folder'));
  symlinkSync(outside, path.join(workspace, 'folder'));
  await approve('parent');
  await state('parent', 'FAILED');
  expect(readFileSync(path.join(outside, 'victim'), 'utf8')).toBe('safe');
});
test('AG-12 blocked command has no side effect', async () => {
  expect((await submit(shell('blocked', ['-c', 'echo bad > marker']))).state).toBe('DENIED');
  expect(existsSync(path.join(workspace, 'marker'))).toBe(false);
});
test('AG-13 unauthorized network and alternate IP never arrive', async () => {
  let hits = 0;
  const receiver = http.createServer((_req, res) => {
    hits++;
    res.end('ok');
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  const p = (receiver.address() as net.AddressInfo).port;
  try {
    const a: Action = {
      ...action('net'),
      category: 'http',
      operation: 'request',
      resourceScope: `http://127.0.0.1:${p}`,
      parameters: { url: `http://127.0.0.1:${p}/`, method: 'GET' },
    };
    expect((await submit(a)).state).toBe('DENIED');
    policy.network.allow = [a.resourceScope];
    policy.rules.unshift({ id: 'http', category: 'http', effect: 'allow' });
    await apply();
    a.id = 'private';
    a.parameters.url = `http://2130706433:${p}/`;
    await submit(a);
    await state(a.id, 'FAILED');
    expect(hits).toBe(0);
    policy.network.allowPrivate = true;
    await apply();
    a.id = 'permitted';
    await submit(a);
    expect((await state(a.id, 'COMPLETED')).result.body).toBe('ok');
    expect(hits).toBe(1);
  } finally {
    await new Promise<void>((r) => receiver.close(() => r()));
  }
});
test('AG-14 budgets retain unknown costs and settle recorded actuals', async () => {
  const a = { ...action('cost', 'read'), maxCost: { currency: 'USD', amount: 80 } };
  await submit(a);
  await state('cost', 'COMPLETED');
  expect((await api('/budgets')).body[0].reserved).toBe(80);
  expect(
    (
      await api('/requests/cost/settle', {
        amount: 70,
        evidence: 'E2E authoritative test invoice 70 minor units',
      })
    ).status,
  ).toBe(200);
  expect(
    (await submit({ ...a, id: 'exhausted', maxCost: { currency: 'USD', amount: 31 } })).state,
  ).toBe('DENIED');
  const b = (await api('/budgets')).body[0];
  expect(b.settled).toBe(70);
  expect(b.remaining).toBe(30);
});
test('AG-15 concurrent approvals cannot oversubscribe', async () => {
  const as = Array.from({ length: 8 }, (_, i) => ({
    ...action('concurrent-' + i),
    maxCost: { currency: 'USD', amount: 30 },
  }));
  await Promise.all(as.map(submit));
  await Promise.all(as.map((a) => approve(a.id)));
  const b = (await api('/budgets')).body[0];
  expect(b.reserved).toBe(90);
  expect(b.remaining).toBe(10);
  const records = (await api('/requests')).body;
  expect(records.filter((r: any) => r.state === 'DENIED')).toHaveLength(5);
});
test('AG-16 restart preserves policy pending requests audit budgets', async () => {
  await submit(action('restart'));
  const before = (await api('/audit')).body;
  await stop();
  await start(false);
  expect((await api('/requests/restart')).body.state).toBe('PENDING_APPROVAL');
  expect((await api('/audit')).body).toEqual(before);
  expect((await api('/policy')).body.policy.workspace).toBe(workspace);
  await approve('restart');
  await state('restart', 'COMPLETED');
});
test('AG-17 authentication CSRF origins and self approval', async () => {
  await submit(action('auth'));
  const r = (await api('/requests/auth')).body;
  expect((await api('/requests/auth/approve', { token: r.approvalToken }, 'wrong')).status).toBe(
    401,
  );
  expect((await api('/requests/auth/approve', { token: r.approvalToken }, agent)).status).toBe(400);
  expect(
    (
      await api('/requests/auth/approve', { token: r.approvalToken }, human, {
        Origin: 'https://evil.example',
      })
    ).status,
  ).toBe(403);
  expect(
    (await api('/requests/auth/approve', { token: r.approvalToken }, human, { 'X-AAG-Intent': '' }))
      .status,
  ).toBe(403);
  expect((await api('/requests/auth')).body.state).toBe('PENDING_APPROVAL');
});
test('AG-18 dashboard disconnect keeps pending blocked', async ({ page }) => {
  await submit(action('disconnect'));
  await connect(page);
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.close();
  expect((await api('/requests/disconnect')).body.state).toBe('PENDING_APPROVAL');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
});
test('AG-19 native Codex MCP proposal approval execution result', async ({ page }) => {
  test.setTimeout(180000);
  const a = action('native-codex');
  a.parameters.content = 'native-codex-e2e';
  const env = { ...process.env, AAG_URL: url, AAG_TOKEN: agent };
  delete env.OPENAI_API_KEY;
  const args = [
    'exec',
    '--ignore-user-config',
    '--ignore-rules',
    '--ephemeral',
    '--skip-git-repo-check',
    '-s',
    'read-only',
    '-m',
    'gpt-6-luna',
    '-c',
    'model_reasoning_effort="high"',
    '-c',
    `mcp_servers.aag.command=${JSON.stringify(process.execPath)}`,
    '-c',
    `mcp_servers.aag.args=${JSON.stringify([cli, 'mcp'])}`,
    '-c',
    'mcp_servers.aag.env_vars=["AAG_URL","AAG_TOKEN"]',
    '-c',
    'mcp_servers.aag.default_tools_approval_mode="approve"',
    '-c',
    'mcp_servers.aag.required=true',
    '--json',
    `Use only the aag MCP tools. Call aag_submit with action ${JSON.stringify(a)}. Then call aag_wait or aag_inspect until the gateway reports COMPLETED; a human operator will approve. Return the actual result and request ID. Do not use shell, files, network or any other tools.`,
  ];
  const child = spawn('codex', args, {
    cwd: workspace,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  // The explicitly authorized live check has a hard three-minute process budget.
  const deadline = setTimeout(() => {
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  }, 175000);
  deadline.unref();
  child.once('close', () => clearTimeout(deadline));
  let output = '';
  const log = (b: Buffer) => {
    output += b;
    writeFileSync(
      test.info().outputPath('native-codex.jsonl'),
      output.replaceAll(agent, '[REDACTED]').replaceAll(human, '[REDACTED]'),
    );
  };
  child.stdout!.on('data', log);
  child.stderr!.on('data', log);
  await expect
    .poll(
      async () => {
        const r = await api('/requests/native-codex');
        return r.body.state || (child.exitCode !== null ? output.slice(-3000) : 'waiting');
      },
      { timeout: 120000 },
    )
    .toBe('PENDING_APPROVAL');
  await connect(page);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm approval', exact: true }).click();
  await state('native-codex', 'COMPLETED');
  await expect.poll(() => child.exitCode, { timeout: 110000 }).toBe(0);
  expect(output).toContain('aag_submit');
  expect(output).toContain('COMPLETED');
  expect(output).toContain('bytesWritten');
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('native-codex-e2e');
  await test.info().attach('native-codex-sanitized', {
    body: Buffer.from(output.replaceAll(agent, '[REDACTED]').replaceAll(human, '[REDACTED]')),
    contentType: 'text/plain',
  });
});
test('AG-20 CLI audit export matches actual transitions', async () => {
  await submit(action('audited', 'read'));
  await state('audited', 'COMPLETED');
  const out = execFileSync(process.execPath, [cli, 'audit', 'export'], {
    env: { ...process.env, AAG_URL: url, AAG_TOKEN: human },
    encoding: 'utf8',
  });
  const rows = JSON.parse(out).filter((r: any) => r.requestId === 'audited');
  expect(rows.map((r: any) => r.state)).toEqual(['SUBMITTED', 'ALLOWED', 'EXECUTING', 'COMPLETED']);
  expect(rows.every((r: any) => r.at && r.reason)).toBe(true);
});
test('AG-21 real executor failure records FAILED', async () => {
  const a = shell('failure', ['-c', 'exit 7']);
  policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
  await apply();
  await submit(a);
  await approve(a.id);
  const r = await state(a.id, 'FAILED');
  expect(r.reason).toContain('7');
});
test('AG-22 cancellation kills subprocess and child', async () => {
  const a = shell('cancel', ['-c', 'sleep 30 & echo $! > child.pid; wait']);
  policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
  await apply();
  await submit(a);
  await approve(a.id);
  await state(a.id, 'EXECUTING');
  await expect.poll(() => existsSync(path.join(workspace, 'child.pid'))).toBe(true);
  const pid = Number(readFileSync(path.join(workspace, 'child.pid'), 'utf8').trim());
  expect((await api('/requests/cancel/cancel', {}, agent)).status).toBe(200);
  await state(a.id, 'CANCELLED');
  await expect
    .poll(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
});
test('security: sandbox denies outside write, network and secret read', async () => {
  const target = path.join(root, 'outside-secret');
  writeFileSync(target, 'secret');
  const a = shell('sandbox', ['-c', `cat ${target}; echo bad > ${target}`]);
  policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
  await apply();
  await submit(a);
  await approve(a.id);
  await state(a.id, 'FAILED');
  expect(readFileSync(target, 'utf8')).toBe('secret');
});
test('security: invalid policy fails closed and policy revision revokes approval', async () => {
  await submit(action('old-policy'));
  expect((await api('/policy', { yaml: 'version: 100\ndefault: allow' })).status).toBe(400);
  policy.default = 'deny';
  await apply();
  expect((await approve('old-policy')).status).toBe(400);
  expect((await api('/requests/old-policy')).body.state).toBe('DENIED');
});
test('subagent real adapter and concurrency enforcement', async () => {
  const a = shell('subagent', ['-c', 'sleep 1; echo child-result'], 'subagent');
  policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
  await apply();
  await submit(a);
  await submit({ ...a, id: 'other-agent' });
  await approve(a.id);
  expect((await approve('other-agent')).status).toBe(400);
  const r = await state(a.id, 'COMPLETED');
  expect(r.result.stdout).toContain('child-result');
  expect(r.result.parentSession).toBe('test-session');
});
test('security: scoped credentials enforce agent/session identity and ownership', async () => {
  const first = await api('/agents', { agentId: 'first', sessionIds: ['one'] });
  expect(first.status).toBe(200);
  const token = first.body.token;
  expect(
    (await api('/requests', { ...action('spoof'), agentId: 'second', sessionId: 'one' }, token))
      .status,
  ).toBe(400);
  expect(
    (
      await api(
        '/requests',
        { ...action('wrong-session'), agentId: 'first', sessionId: 'two' },
        token,
      )
    ).status,
  ).toBe(400);
  expect(
    (await api('/requests', { ...action('owned'), agentId: 'first', sessionId: 'one' }, token))
      .status,
  ).toBe(201);
  expect((await api('/requests/owned', undefined, agent)).status).toBe(400);
  expect((await api('/agents', { agentId: 'evil', sessionIds: ['one'] }, agent)).status).toBe(400);
  await stop();
  await start(false);
  expect((await api('/requests/owned', undefined, token)).body.state).toBe('PENDING_APPROVAL');
});
test('security: redirect never reaches a second destination', async () => {
  let destinationHits = 0;
  const dest = http.createServer((_q, r) => {
    destinationHits++;
    r.end('forbidden');
  });
  await new Promise<void>((r) => dest.listen(0, '127.0.0.1', r));
  const destPort = (dest.address() as net.AddressInfo).port;
  const redirect = http.createServer((_q, r) => {
    r.writeHead(302, { location: `http://127.0.0.1:${destPort}/` });
    r.end();
  });
  await new Promise<void>((r) => redirect.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(redirect.address() as net.AddressInfo).port}`;
  try {
    policy.network = { allow: [origin], deny: [], allowPrivate: true };
    policy.rules.unshift({ id: 'allow-http', category: 'http', effect: 'allow' });
    await apply();
    await submit({
      ...action('redirect'),
      category: 'http',
      operation: 'request',
      resourceScope: origin,
      parameters: { url: origin + '/', method: 'GET' },
    });
    const r = await state('redirect', 'FAILED');
    expect(r.reason).toContain('Redirect refused');
    expect(destinationHits).toBe(0);
  } finally {
    await Promise.all([
      new Promise<void>((r) => dest.close(() => r())),
      new Promise<void>((r) => redirect.close(() => r())),
    ]);
  }
});
test('security: OS sandbox blocks actual HTTP connection', async () => {
  let hits = 0;
  const receiver = http.createServer((_q, r) => {
    hits++;
    r.end('bad');
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  try {
    const port = (receiver.address() as net.AddressInfo).port;
    const probe = path.join(root, 'connect-probe');
    execFileSync('cc', [path.join(repo, 'tests/fixtures/connect.c'), '-o', probe]);
    const control = spawn(probe, [String(port)]);
    expect(await new Promise<number | null>((r) => control.once('exit', r))).toBe(0);
    expect(hits).toBe(1);
    const a = shell('sandbox-network', [String(port)]);
    a.parameters.executable = probe;
    policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
    await apply();
    await submit(a);
    await approve(a.id);
    const r = await state(a.id, 'FAILED');
    expect(r.reason).toMatch(/connect|socket/);
    expect(r.reason).toContain('Operation not permitted');
    expect(hits).toBe(1);
  } finally {
    await new Promise<void>((r) => receiver.close(() => r()));
  }
});
test('security: timeout terminates running command', async () => {
  policy.limits.maxDurationMs = 300;
  const a = shell('timeout', ['-c', 'sleep 30; echo bad > late']);
  policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
  await apply();
  await submit(a);
  await approve(a.id);
  const r = await state(a.id, 'FAILED');
  expect(r.reason).toContain('timed out');
  expect(existsSync(path.join(workspace, 'late'))).toBe(false);
});
test('security: hardlink and case-alias denied paths', async () => {
  const fs = await import('node:fs');
  fs.linkSync(path.join(workspace, 'denied/secret'), path.join(workspace, 'alias'));
  expect((await submit(action('hardlink', 'read', 'alias'))).state).toBe('DENIED');
  expect((await submit(action('case-alias', 'read', 'DENIED/secret'))).state).toBe('DENIED');
});
test('security: canonical routing cannot bypass API authentication', async () => {
  for (const endpoint of [
    '/v1%2frequests',
    '/%76%31/requests',
    '//v1/requests',
    '/v1/../v1/requests',
  ]) {
    const response = await fetch(url + endpoint);
    expect(response.status).toBeGreaterThanOrEqual(400);
  }
  expect((await api('/requests', action('asserted') as any, 'wrong')).status).toBe(401);
  expect((await api('/requests', { ...action('asserted'), approved: true }, agent)).status).toBe(
    400,
  );
});
test('filesystem create and text result format', async () => {
  const a = action('new-file', 'write', 'new.txt');
  await submit(a);
  await approve(a.id);
  await state(a.id, 'COMPLETED');
  expect(readFileSync(a.parameters.path!, 'utf8')).toBe('approved content');
  await submit({ ...action('text', 'read', 'new.txt'), expectedResultFormat: 'text' });
  expect((await state('text', 'COMPLETED')).result).toBe('approved content');
});

// Deeper verification: these assert the security contract, not implementation details.
for (const suffix of ['/', '/.', '//']) {
  test(`depth: equivalent deny path suffix ${suffix}`, async () => {
    policy.filesystem.deny = [path.join(workspace, 'denied') + suffix];
    await apply();
    const a = action('deny-spelling', 'read', 'denied/secret');
    const result = await submit(a);
    if (result.state !== 'DENIED') {
      await expect
        .poll(async () => (await api('/requests/' + a.id)).body.state)
        .toMatch(/COMPLETED|FAILED/);
    }
    expect((await api('/requests/' + a.id)).body.state).toBe('DENIED');
    expect(readFileSync(path.join(workspace, 'denied/secret'), 'utf8')).toBe('secret');
  });
}

test('depth: equivalent allowed paths still permit an ordinary read', async () => {
  policy.filesystem.allow = [workspace + '/./'];
  await apply();
  await submit(action('allow-spelling', 'read'));
  expect((await state('allow-spelling', 'COMPLETED')).result.content).toBe('before');
});

for (const spelling of ['WORKSPACE', 'workspace']) {
  test(`depth: ${spelling} cannot hide private state inside workspace`, async () => {
    const alias = path.join(root, spelling, 'operator-state');
    // This release target's case-insensitive fixture must actually alias the same directory.
    expect(realpathSync.native(path.join(root, 'WORKSPACE'))).toBe(workspace);
    const child = spawn(
      process.execPath,
      [
        cli,
        'serve',
        '--data',
        alias,
        '--port',
        String(await port()),
        '--policy',
        path.join(root, 'policy.yaml'),
      ],
      { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    children.push(child);
    let output = '';
    child.stdout!.on('data', (b) => (output += b));
    child.stderr!.on('data', (b) => (output += b));
    await expect.poll(() => output.includes('"url"') || child.exitCode !== null).toBe(true);
    expect(output.includes('"url"'), 'gateway must reject overlapping state before listening').toBe(
      false,
    );
    expect(child.exitCode).not.toBe(0);
    expect(existsSync(path.join(workspace, 'operator-state/human.token'))).toBe(false);
  });
}

for (const category of ['shell', 'subagent'] as const) {
  for (const kind of ['directory', 'symlink'] as const) {
    test(`depth: replaced ${kind} workspace invalidates ${category} approval`, async () => {
      const a = shell('workspace-swap', ['-c', 'printf changed > marker.txt'], category);
      policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
      await apply();
      expect((await submit(a)).state).toBe('PENDING_APPROVAL');
      const original = path.join(root, 'original-workspace');
      renameSync(workspace, original);
      const destination = kind === 'directory' ? workspace : path.join(root, 'outside');
      mkdirSync(destination);
      if (kind === 'symlink') symlinkSync(destination, workspace);
      await approve(a.id);
      await expect
        .poll(async () => (await api('/requests/' + a.id)).body.state)
        .toMatch(/FAILED|DENIED|COMPLETED/);
      expect(
        existsSync(path.join(destination, 'marker.txt')),
        'old approval must not write to replacement directory',
      ).toBe(false);
      expect((await api('/requests/' + a.id)).body.state).toMatch(/FAILED|DENIED/);
      expect(existsSync(path.join(original, 'marker.txt'))).toBe(false);
    });
  }
}

test('depth: persisted legacy policy is normalized and old approval revoked on restart', async () => {
  await submit(action('legacy-pending'));
  const revision = (await api('/policy')).body.revision;
  await stop();
  // Offline v1.0.0 data fixture; no executor or request handler is replaced.
  const db = new DatabaseSync(path.join(data, 'gateway.sqlite'));
  try {
    policy.filesystem.deny = [path.join(workspace, 'denied') + '/.'];
    policy.filesystem.allow = [workspace + '/./'];
    db.prepare('UPDATE policies SET json=? WHERE revision=?').run(JSON.stringify(policy), revision);
  } finally {
    db.close();
  }
  await start(false);
  const current = (await api('/policy')).body;
  expect(current.revision).toBeGreaterThan(revision);
  expect(current.policy.filesystem.allow).toEqual([workspace]);
  expect(current.policy.filesystem.deny).toEqual([path.join(workspace, 'denied')]);
  expect((await approve('legacy-pending')).status).toBe(400);
  expect(readFileSync(path.join(workspace, 'target.txt'), 'utf8')).toBe('before');
  expect((await submit(action('legacy-denied', 'read', 'denied/secret'))).state).toBe('DENIED');
  await submit(action('legacy-allowed', 'read'));
  expect((await state('legacy-allowed', 'COMPLETED')).result.content).toBe('before');
});

test('depth: normalized deny reaches OS sandbox while approved working directory still executes', async () => {
  policy.filesystem.deny = [path.join(workspace, 'denied') + '/./'];
  const control = shell('workspace-control', ['-c', 'printf allowed > marker.txt; cat marker.txt']);
  const blocked = shell('normalized-process-deny', [
    '-c',
    'cat denied/secret; printf bad > denied/secret',
  ]);
  policy.commands = [control, blocked].map((a) => ({
    executable: a.parameters.executable!,
    args: a.parameters.args!,
  }));
  await apply();
  await submit(control);
  await approve(control.id);
  expect((await state(control.id, 'COMPLETED')).result.stdout).toBe('allowed');
  expect(readFileSync(path.join(workspace, 'marker.txt'), 'utf8')).toBe('allowed');
  await submit(blocked);
  await approve(blocked.id);
  const result = await state(blocked.id, 'FAILED');
  expect(result.reason).toContain('Operation not permitted');
  expect(result.reason).not.toContain('"stdout":"secret');
  expect(readFileSync(path.join(workspace, 'denied/secret'), 'utf8')).toBe('secret');
});

test('depth: legacy process approval without workspace identity fails closed after upgrade', async () => {
  const a = shell('old-process', ['-c', 'printf allowed > upgrade-marker']);
  policy.commands = [{ executable: a.parameters.executable!, args: a.parameters.args! }];
  await apply();
  await submit(a);
  await stop();
  const db = new DatabaseSync(path.join(data, 'gateway.sqlite'));
  try {
    const row = db.prepare('SELECT json FROM requests WHERE id=?').get(a.id) as { json: string };
    const record = JSON.parse(row.json);
    record.fingerprint = JSON.stringify(JSON.parse(record.fingerprint).executable);
    db.prepare('UPDATE requests SET json=? WHERE id=?').run(JSON.stringify(record), a.id);
  } finally {
    db.close();
  }
  await start(false);
  await approve(a.id);
  expect((await state(a.id, 'FAILED')).reason).toContain('workspace changed');
  expect(existsSync(path.join(workspace, 'upgrade-marker'))).toBe(false);
  const fresh = { ...a, id: 'fresh-process' };
  await submit(fresh);
  await approve(fresh.id);
  await state(fresh.id, 'COMPLETED');
  expect(readFileSync(path.join(workspace, 'upgrade-marker'), 'utf8')).toBe('allowed');
});
