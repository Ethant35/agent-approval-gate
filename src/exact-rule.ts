// Author: Ethan. "Always allow this exact action" rules.
// A rule stores a digest of the complete action, so any change to the path, contents,
// arguments, URL, body, runner or declared cost needs a new approval. Workspace, deny-list,
// command and network checks still run before any rule.
import { createHash, randomBytes } from 'node:crypto';
import type { Action, Policy } from './contracts.js';
import { evaluate, ruleMatches } from './policy.js';

export type ExactRule = Policy['rules'][number] & {
  exact: NonNullable<Policy['rules'][number]['exact']>;
};
const MAX_EXACT_RULES = 100;
// The policy API accepts at most this many characters; a larger policy could not be edited.
const MAX_POLICY_CHARACTERS = 100_000;

export function createExactRule(action: Action): ExactRule {
  return {
    id: 'always-' + randomBytes(8).toString('hex'),
    agentId: action.agentId,
    category: action.category,
    operation: action.operation,
    exact: {
      resourceScope: action.resourceScope,
      sha256: exactDigest(action),
      requestId: action.id,
    },
    effect: 'allow',
  };
}

export function exactDigest(action: Action): string {
  // Entries, not an object: key order in the request must not matter, and every parameter
  // that the schema accepts now or later is covered.
  const parameters = Object.entries(action.parameters)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const cost = action.maxCost ? [action.maxCost.currency, action.maxCost.amount] : null;
  return createHash('sha256')
    .update(
      JSON.stringify([
        'aag-exact-action-v1',
        action.category,
        action.operation,
        action.resourceScope,
        parameters,
        cost,
      ]),
    )
    .digest('hex');
}

// Adds the rule just before the approval rule it must override, so explicit deny rules
// and earlier rules keep their precedence.
export function withExactRule(policy: Policy, action: Action, rule: ExactRule): Policy {
  const current = evaluate(policy, action);
  if (current.effect === 'allow') throw Error('Policy already allows this action.');
  if (
    current.effect === 'deny' ||
    policy.rules.some((r) => r.effect === 'deny' && ruleMatches(r, action))
  )
    throw Error('A deny rule covers this action. An always-allow rule cannot override it.');
  if (policy.rules.filter((r) => r.exact).length >= MAX_EXACT_RULES)
    throw Error('Always-allow rule limit reached. Revoke a rule first.');
  const index = policy.rules.findIndex((r) => ruleMatches(r, action));
  const rules = [...policy.rules];
  rules.splice(index < 0 ? rules.length : index, 0, rule);
  const draft = { ...policy, rules };
  if (JSON.stringify(draft).length > MAX_POLICY_CHARACTERS)
    throw Error('The policy is too large for another rule. Revoke a rule first.');
  return draft;
}

export function withoutExactRule(policy: Policy, id: string): Policy {
  if (!policy.rules.some((r) => r.id === id && r.exact)) throw Error('Always-allow rule not found');
  return { ...policy, rules: policy.rules.filter((r) => r.id !== id) };
}
