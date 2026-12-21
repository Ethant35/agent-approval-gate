// Author: Ethan. An always-allow rule must cover one exact action and nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { fixture, until } from './fixture.mjs';
import { createExactRule, exactDigest, withExactRule } from '../../dist/exact-rule.js';
import { evaluate, parsePolicy } from '../../dist/policy.js';

const action = (extra = {}, parameters = { path: '/w/a', content: 'x' }) => ({
  id: 'a',
  agentId: 'agent',
  sessionId: 's',
  category: 'filesystem',
  operation: 'write',
  parameters,
  resourceScope: '/w/a',
  timestamp: '2026-12-21T00:00:00.000Z',
  requestedPermissions: [],
  expectedResultFormat: 'json',
  ...extra,
});

test('digest ignores key order and identity but separates every hostile variant', () => {
  const same = exactDigest(action());
  assert.equal(exactDigest(action({}, { content: 'x', path: '/w/a' })), same);
  assert.equal(exactDigest(action({}, { path: '/w/a', content: 'x', body: undefined })), same);
  assert.equal(exactDigest(action({ id: 'b', sessionId: 't' })), same);
  const variants = [
    action(),
    action({ operation: 'read' }),
    action({ category: 'http' }),
    action({ resourceScope: '/w/b' }),
    action({ maxCost: { currency: 'USD', amount: 0 } }),
    action({ maxCost: { currency: 'USD', amount: 1 } }),
    action({ maxCost: { currency: 'EUR', amount: 1 } }),
    action({}, { path: '/w/a' }),
    action({}, { path: '/w/a', content: '' }),
    action({}, { path: '/w/a', content: 'x\n' }),
    action({}, { path: '/w/a', content: 'X' }),
    action({}, { path: '/w/a', content: 'x\0' }),
    action({}, { path: '/w/a', content: 'x\u200b' }),
    action({}, { path: '/w/a', body: 'x' }),
    action({}, { path: '/w/a","content":"x' }),
    action({}, { path: '/w/A', content: 'x' }),
    action({}, { path: '/w//a', content: 'x' }),
    action({}, { path: '/w/a', content: '\u00e9' }),
    action({}, { path: '/w/a', content: 'e\u0301' }),
    action({}, { path: '/w/a', content: '\ud800' }),
    action({}, { path: '/w/a', content: '\udfff' }),
    action({}, { path: '/w/a', content: '\\ud800' }),
    action({}, { path: '/w/a', content: '\ufffd' }),
    action({}, { executable: '/bin/a', args: ['b c'] }),
    action({}, { executable: '/bin/a', args: ['b', 'c'] }),
    action({}, { executable: '/bin/a', args: ['c', 'b'] }),
    action({}, { executable: '/bin/a', args: ['b', 'c', ''] }),
    action({}, { executable: '/bin/a', args: [] }),
    action({}, { executable: '/bin/a' }),
    action({}, { url: 'https://a.test/?q=1', method: 'GET' }),
    action({}, { url: 'https://a.test/?q=2', method: 'GET' }),
    action({}, { url: 'https://a.test/?q=1', method: 'POST' }),
  ];
  assert.equal(new Set(variants.map(exactDigest)).size, variants.length);
});

test('generated actions match a rule only when their parameters are identical', () => {
  const parameters = fc.record(
    {
      path: fc.string({ unit: 'binary' }),
      content: fc.string({ unit: 'binary' }),
      args: fc.array(fc.string({ unit: 'binary' }), { maxLength: 4 }),
    },
    { requiredKeys: [] },
  );
  fc.assert(
    fc.property(parameters, parameters, (left, right) => {
      const canonical = (p) => JSON.stringify([p.path ?? null, p.content ?? null, p.args ?? null]);
      assert.equal(
        exactDigest(action({}, left)) === exactDigest(action({}, right)),
        canonical(left) === canonical(right),
      );
      assert.equal(exactDigest(action({}, structuredClone(left))), exactDigest(action({}, left)));
    }),
    { seed: 20261221, numRuns: 2000 },
  );
});

test('policy schema rejects broad, malformed or non-allow exact rules', async () => {
  const f = await fixture();
  try {
    const target = f.action('source');
    const rule = createExactRule(target);
    const parse = (r) => parsePolicy(JSON.stringify({ ...f.policy, rules: [r] }));
    assert.deepEqual(parse(rule).rules, [rule]);
    const without = (key) => Object.fromEntries(Object.entries(rule).filter(([k]) => k !== key));
    for (const bad of [
      without('agentId'),
      without('category'),
      without('operation'),
      { ...rule, effect: 'deny' },
      { ...rule, effect: 'approval' },
      { ...rule, exact: {} },
      { ...rule, exact: null },
      { ...rule, exact: { ...rule.exact, sha256: rule.exact.sha256.toUpperCase() } },
      { ...rule, exact: { ...rule.exact, sha256: rule.exact.sha256 + '0' } },
      { ...rule, exact: { ...rule.exact, sha256: rule.exact.sha256 + '\n' } },
      { ...rule, exact: { ...rule.exact, requestId: '../x' } },
      { ...rule, exact: { ...rule.exact, pattern: '*' } },
    ])
      assert.throws(() => parse(bad), undefined, JSON.stringify(bad));
  } finally {
    await f.cleanup();
  }
});

test('rules keep deny precedence, override only approval and stay bounded', async () => {
  const f = await fixture();
  try {
    const target = f.action('source');
    const rule = createExactRule(target);
    const approval = { id: 'ask', category: 'filesystem', effect: 'approval' };
    const deny = { id: 'never', agentId: 'agent', effect: 'deny' };
    const other = { id: 'other', agentId: 'someone', effect: 'deny' };
    const draft = withExactRule({ ...f.policy, rules: [other, approval] }, target, rule);
    assert.deepEqual(
      draft.rules.map((r) => r.id),
      ['other', rule.id, 'ask'],
    );
    assert.equal(evaluate(draft, target).effect, 'allow');
    assert.equal(evaluate(draft, { ...target, agentId: 'agent2' }).effect, 'approval');
    for (const rules of [[deny], [deny, approval], [approval, deny]])
      assert.throws(() => withExactRule({ ...f.policy, rules }, target, rule), /deny rule/);
    assert.throws(() => withExactRule({ ...f.policy, default: 'deny' }, target, rule), /deny rule/);
    assert.throws(() => withExactRule(draft, target, rule), /already allows/);
    // Resource limits run before rules, so a later block always wins.
    for (const change of [
      { filesystem: { allow: [f.workspace], deny: [target.resourceScope] } },
      { filesystem: { allow: [], deny: [] } },
    ])
      assert.throws(() => evaluate({ ...draft, ...change }, target), /scope denied/);
    const many = Array.from({ length: 100 }, (_, i) => ({
      ...createExactRule({ ...target, agentId: 'a' + i }),
    }));
    assert.throws(() => withExactRule({ ...f.policy, rules: many }, target, rule), /limit/);
    const long = Array.from({ length: 30 }, (_, i) =>
      createExactRule({ ...target, agentId: 'a' + i, resourceScope: '/' + 'x'.repeat(4000) }),
    );
    assert.throws(() => withExactRule({ ...f.policy, rules: long }, target, rule), /too large/);
  } finally {
    await f.cleanup();
  }
});

test('saving needs a human, a fresh one-time rehearsal and explicit confirmation', async () => {
  const f = await fixture();
  try {
    const s = await f.start();
    const url = '/requests/source/always-allow';
    await s.api('/requests', f.action('source'), 'agent');
    await s.api('/requests', f.action('second'), 'agent');
    await s.api('/requests', f.action('rejected'), 'agent');
    await s.api('/requests/rejected/deny', {});
    const before = (await s.api('/policy')).body;
    const history = (await s.api('/audit')).body;

    assert.equal((await s.api(url + '/rehearse', {}, 'agent')).status, 400);
    assert.equal((await s.api('/requests/rejected/always-allow/rehearse', {})).status, 400);
    assert.equal((await s.api('/requests/missing/always-allow/rehearse', {})).status, 400);
    const rehearsed = await s.api(url + '/rehearse', {});
    assert.equal(rehearsed.status, 200);
    const { rehearsal, results, rule } = rehearsed.body;
    assert.deepEqual(
      [results[0].id, results[0].current.effect, results[0].draft.effect],
      ['source', 'approval', 'allow'],
    );
    assert.deepEqual((await s.api('/policy')).body, before, 'rehearsal must not save');
    assert.deepEqual((await s.api('/audit')).body, history, 'rehearsal must not transition');

    const confirm = true;
    assert.equal((await s.api(url, { rehearsal, confirm }, 'agent')).status, 400);
    for (const body of [
      {},
      { confirm },
      { rehearsal },
      { rehearsal, confirm: false },
      { rehearsal, confirm: 'true' },
      { rehearsal: '0'.repeat(64), confirm },
      { rehearsal, confirm, rule: { ...rule, agentId: 'other' } },
    ])
      assert.equal((await s.api(url, body)).status, 400, JSON.stringify(body));
    assert.equal(
      (await s.api('/requests/second/always-allow', { rehearsal, confirm })).status,
      400,
      'a ticket is bound to its request',
    );
    // A policy change after rehearsal makes the ticket stale and consumes it.
    await s.api('/policy', { yaml: JSON.stringify(f.policy) });
    assert.equal((await s.api(url, { rehearsal, confirm })).status, 409);
    assert.equal((await s.api(url, { rehearsal, confirm })).status, 400);
    assert.deepEqual((await s.api('/policy')).body.policy.rules, []);

    const again = (await s.api(url + '/rehearse', {})).body;
    const saved = await s.api(url, { rehearsal: again.rehearsal, confirm });
    assert.equal(saved.status, 200);
    assert.deepEqual((await s.api('/policy')).body.policy.rules, [again.rule]);
    assert.equal((await s.api(url, { rehearsal: again.rehearsal, confirm })).status, 400);
    assert.ok(
      (await s.api('/audit')).body.some((e) => e.reason.includes(`${again.rule.id} from request`)),
    );
    // Saving does not run or approve the source request.
    assert.equal((await s.api('/requests/source')).body.state, 'PENDING_APPROVAL');
    assert.equal(fs.readFileSync(path.join(f.workspace, 'target'), 'utf8'), 'original');
  } finally {
    await f.cleanup();
  }
});

test('a saved rule runs only the exact action, survives restart and can be revoked', async () => {
  const f = await fixture();
  try {
    let s = await f.start();
    const target = path.join(f.workspace, 'target');
    const submit = async (id, extra, who = 'agent') =>
      (await s.api('/requests', f.action(id, extra), who)).body;
    await submit('source');
    const { approvalToken } = (await s.api('/requests/source')).body;
    await s.api('/requests/source/approve', { token: approvalToken });
    await until(async () => (await s.api('/requests/source')).body.state === 'COMPLETED');
    const { rehearsal, rule } = (await s.api('/requests/source/always-allow/rehearse', {})).body;
    await s.api('/requests/source/always-allow', { rehearsal, confirm: true });

    const runs = async (id, extra) => {
      fs.writeFileSync(target, 'changed');
      const { state } = await submit(id, extra);
      assert.notEqual(state, 'PENDING_APPROVAL');
      await until(async () => (await s.api('/requests/' + id)).body.state === 'COMPLETED');
      assert.equal(fs.readFileSync(target, 'utf8'), 'approved');
    };
    await runs('repeat');
    await runs('reordered', { parameters: { content: 'approved', path: target } });
    const waits = async (id, extra, who) =>
      assert.equal((await submit(id, extra, who)).state, 'PENDING_APPROVAL', id);
    await waits('content', { parameters: { path: target, content: 'approved ' } });
    await waits('extra-key', { parameters: { path: target, content: 'approved', body: 'x' } });
    const sibling = target + '2';
    await waits('sibling', {
      parameters: { path: sibling, content: 'approved' },
      resourceScope: sibling,
    });
    await waits('alias', {
      parameters: { path: f.workspace + '//target', content: 'approved' },
    });
    await waits('case', {
      parameters: { path: path.join(f.workspace, 'TARGET'), content: 'approved' },
      resourceScope: path.join(f.workspace, 'TARGET'),
    });
    await waits('read', { operation: 'read', parameters: { path: target } });
    await waits('cost', { maxCost: { currency: 'USD', amount: 1 } });
    await waits('other-agent', { agentId: 'agent2' }, 'human');

    await f.stop(s.child);
    s = await f.start(false);
    await runs('after-restart');
    const detail = `/policy/always-allow/${rule.id}`;
    assert.equal((await s.api(detail, undefined, 'agent')).status, 400);
    assert.equal((await s.api(detail)).body.action.id, 'source');

    // A block added later wins over the rule.
    const { revision, policy } = (await s.api('/policy')).body;
    const blocked = { ...policy, filesystem: { allow: [f.workspace], deny: [target] } };
    await s.api('/policy', { yaml: JSON.stringify(blocked) });
    assert.equal((await submit('blocked')).state, 'DENIED');
    await s.api('/policy', { yaml: JSON.stringify(policy) });

    assert.equal((await s.api(detail + '/revoke', { expectedRevision: revision })).status, 409);
    const now = (await s.api('/policy')).body.revision;
    assert.equal((await s.api(detail + '/revoke', { expectedRevision: now }, 'agent')).status, 400);
    assert.equal((await s.api(detail + '/revoke', {})).status, 400);
    assert.equal((await s.api(detail + '/revoke', { expectedRevision: now })).status, 200);
    await waits('after-revoke');
    assert.equal(
      (await s.api(detail + '/revoke', { expectedRevision: now + 1 })).status,
      400,
      'already revoked',
    );
    // Revocation cannot remove an ordinary rule.
    const plain = { ...f.policy, rules: [{ id: 'plain', effect: 'deny' }] };
    const applied = (await s.api('/policy', { yaml: JSON.stringify(plain) })).body.revision;
    const refused = await s.api('/policy/always-allow/plain/revoke', { expectedRevision: applied });
    assert.equal(refused.status, 400);
    assert.equal((await s.api('/policy')).body.policy.rules.length, 1);
  } finally {
    await f.cleanup();
  }
});

test('rule details never show a request that the rule does not match', async () => {
  const f = await fixture();
  try {
    const s = await f.start();
    await s.api('/requests', f.action('harmless'), 'agent');
    const rule = createExactRule(
      f.action('harmless', { parameters: { path: '/other', content: 'harmful' } }),
    );
    await s.api('/policy', { yaml: JSON.stringify({ ...f.policy, rules: [rule] }) });
    const detail = await s.api('/policy/always-allow/' + rule.id);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.action, null);
  } finally {
    await f.cleanup();
  }
});
