// Author: Ethan. A long Codex session must stay possible to disconnect.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import {
  cleanupOrphanedCodexSessions,
  startCodexSession,
  terminateProcessIdentities,
} from '../../dist/codex-session.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until(check, message, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return;
    await wait(25);
  }
  assert.fail(message);
}
const temporary = (name) =>
  fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `aag-${name}-`)));
function identity(pid) {
  const field = (name) =>
    execFileSync('/bin/ps', ['-ww', '-o', `${name}=`, '-p', String(pid)], { encoding: 'utf8' });
  return {
    pid,
    parent: Number(field('ppid')),
    group: Number(field('pgid')),
    state: field('stat').trim(),
    startedAt: field('lstart').trim(),
    command: field('command').trimEnd(),
  };
}

test('Disconnect works after many commands, with one long command and a detached process', async () => {
  const root = temporary('long-session');
  const at = (name) => path.join(root, name);
  // The fake Codex runs 160 short commands, a command line over 4,096 characters, and a process that leaves the tree.
  fs.writeFileSync(
    at('codex'),
    `#!/bin/sh
i=0; while [ $i -lt 160 ]; do /bin/sleep 0.06 & i=$((i+1)); [ $((i % 8)) -eq 0 ] && wait; done
/bin/sh -c 'while :; do /bin/sleep 1; done' '${'x'.repeat(5000)}' & echo $! > '${at('long.pid')}'
/bin/sh -c "/bin/sh -c 'while :; do /bin/sleep 1; done' detached & echo \\$! > '${at('detached.pid')}'; /bin/sleep 1"
echo ready > '${at('ready')}'
while :; do /bin/sleep 1; done
`,
    { mode: 0o700 },
  );
  const stub = createServer((_req, res) => res.end('{"ok":true}'));
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  const connectionId = randomUUID();
  let child;
  let session;
  const pids = [];
  try {
    session = await startCodexSession(
      {
        dataDir: root,
        workspace: root,
        url: `http://127.0.0.1:${stub.address().port}`,
        token: randomBytes(32).toString('hex'),
        agentId: 'test',
        sessionId: 'test',
        connectionId,
      },
      {
        codexPath: at('codex'),
        openTerminal: async (command) => {
          child = spawn('/bin/zsh', [command], { stdio: 'ignore' });
        },
      },
    );
    await until(() => fs.existsSync(at('ready')), 'the fake Codex did not get ready');
    for (const name of ['long.pid', 'detached.pid'])
      pids.push(Number(fs.readFileSync(at(name), 'utf8')));
    const marker = () => JSON.parse(fs.readFileSync(at(`codex-${connectionId}.pid`), 'utf8'));
    await until(
      () => pids.every((pid) => marker().processes.some((row) => row.pid === pid)),
      'the marker must keep the long command and the detached process',
    );
    assert.ok(marker().processes.length < 20, 'finished commands must leave the marker');
    pids.push(...marker().processes.map((row) => row.pid));
    await session.stop();
    session = undefined;
    await until(() => !pids.some(alive), 'every recorded process must stop', 3000);
    assert.equal(fs.existsSync(at(`codex-${connectionId}.pid`)), false);
  } finally {
    await session?.stop().catch(() => undefined);
    for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
    child?.kill('SIGKILL');
    stub.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('gateway start recovers a marker that an older version wrote with a long command', async () => {
  const root = temporary('old-marker');
  const id = randomUUID();
  const child = spawn('/bin/sh', ['-c', 'while :; do /bin/sleep 1; done', 'x'.repeat(5000)], {
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try {
    const row = identity(child.pid);
    assert.ok(row.command.length > 4096);
    // PID 999999 cannot exist on macOS, so the launcher itself is gone.
    fs.writeFileSync(
      path.join(root, `codex-${id}.pid`),
      JSON.stringify({ pid: 999_999, connectionId: id, processes: [row] }),
      { mode: 0o600 },
    );
    await cleanupOrphanedCodexSessions(root);
    await exited;
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    child.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cleanup never signals a process whose identity differs from the record', async () => {
  const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
  try {
    await new Promise((resolve) => child.once('spawn', resolve));
    const row = identity(child.pid);
    for (const change of [
      { command: `${row.command}1` },
      { command: 'y'.repeat(5000) },
      { startedAt: 'Thu Jan  1 00:00:00 2026' },
      { group: row.group + 1 },
    ])
      await terminateProcessIdentities([{ ...row, ...change }]);
    await wait(100);
    assert.equal(child.exitCode ?? child.signalCode, null);
    await terminateProcessIdentities([row]);
    await until(() => child.signalCode === 'SIGTERM', 'the matching process must stop', 2000);
  } finally {
    child.kill('SIGKILL');
  }
});
