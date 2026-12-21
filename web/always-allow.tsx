// Author: Ethan. Rehearse, save, inspect and revoke rules for one exact action.
import React, { useEffect, useId, useRef, useState } from 'react';
import type { Action, Policy, RequestRecord } from '../src/contracts.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Decision = { effect: string; reason: string };
type Rehearsal = {
  rehearsal: string;
  revision: number;
  results: { id: string; current: Decision; draft: Decision }[];
};
const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });
const message = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;

// Show invisible and direction-changing characters as escapes: this text is approved for
// every later run, so it must not look like something else.
function visible(value: unknown) {
  return (JSON.stringify(value, null, 2) ?? '').replace(
    /[\p{Cf}\p{Zl}\p{Zp}\u007f-\u009f]/gu,
    (character) =>
      Array.from(
        { length: character.length },
        (_, index) => '\\u' + character.charCodeAt(index).toString(16).padStart(4, '0'),
      ).join(''),
  );
}

function effectNote(action: Action) {
  if (action.category === 'filesystem')
    return action.operation === 'write'
      ? 'Each run replaces the file with exactly this content, even if the file changed.'
      : 'Each run returns whatever the file contains at that time.';
  if (action.category === 'http') return 'Each run sends exactly this request again.';
  return 'The command can have different effects if files it uses change. An agent that can edit those files can change what this command does.';
}

function ExactAction({ action }: { action: Action }) {
  return (
    <>
      <span>
        Agent {action.agentId}, in any session · {action.category} {action.operation}
      </span>
      <span>Scope: {visible(action.resourceScope)}</span>
      <pre tabIndex={0} aria-label="Exact parameters">
        {visible(action.parameters)}
      </pre>
      {action.maxCost && (
        <span>
          Declared maximum cost for each run: {action.maxCost.amount} {action.maxCost.currency}{' '}
          minor units, within the session budget
        </span>
      )}
    </>
  );
}

export function AlwaysAllowButton({
  api,
  requestId,
  pending,
  revision,
  onSaved,
}: {
  api: Api;
  requestId: string;
  pending: boolean;
  revision: number;
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState<{ action: Action; rehearsal: Rehearsal } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);
  const path = `/v1/requests/${encodeURIComponent(requestId)}`;
  const rehearse = async () => {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const rehearsal = await api<Rehearsal>(path + '/always-allow/rehearse', post({}));
      const { action } = await api<RequestRecord>(path);
      setOpen({ action, rehearsal });
    } catch (cause) {
      setError(message(cause, 'The rule could not be rehearsed.'));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    dialog.current?.close();
    setOpen(null);
    setError('');
    trigger.current?.focus();
  };
  const save = async () => {
    if (!open) return;
    setBusy(true);
    setError('');
    try {
      await api(
        path + '/always-allow',
        post({ rehearsal: open.rehearsal.rehearsal, confirm: true }),
      );
      close();
      setSaved(true);
      await onSaved();
    } catch (cause) {
      setError(message(cause, 'The rule could not be saved.'));
    } finally {
      setBusy(false);
    }
  };
  const stale = open !== null && open.rehearsal.revision !== revision;
  const [target, ...others] = open?.rehearsal.results ?? [];
  const changed = others.filter((r) => r.current.effect !== r.draft.effect);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="button button-quiet"
        disabled={busy}
        onClick={() => void rehearse()}
      >
        Always allow…
      </button>
      {saved && <p role="status">Rule saved. Pending requests must be submitted again.</p>}
      {error && !open && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      {open && target && (
        <dialog
          ref={dialog}
          className="confirm-modal always-allow"
          aria-labelledby={titleId}
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <button
            className="modal-close"
            type="button"
            aria-label="Close without saving"
            autoFocus
            onClick={close}
          >
            ×
          </button>
          <h2 id={titleId}>Always allow this exact action?</h2>
          <p>
            Later requests that match every detail below run without asking. Any difference still
            needs approval. {effectNote(open.action)}
          </p>
          <div className="confirm-summary">
            <ExactAction action={open.action} />
          </div>
          <section aria-label="Rule rehearsal">
            <h3>Rehearsal</h3>
            <p>
              This action: {target.current.effect} now, {target.draft.effect} with the rule.
            </p>
            <p>
              {others.length === 0
                ? 'There are no other recent requests to check.'
                : changed.length === 0
                  ? `Other recent requests checked: ${others.length}. None changes.`
                  : `Other recent requests that also change: ${changed.map((r) => r.id).join(', ')}.`}
            </p>
            <p>
              Nothing is saved yet. Saving changes the policy, so{' '}
              {pending
                ? 'this request and all other pending requests must be submitted again.'
                : 'all pending requests must be submitted again.'}
            </p>
          </section>
          {stale && <p role="alert">The policy changed. Close this and rehearse again.</p>}
          {error && (
            <p role="alert" className="field-error">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button className="button button-quiet" type="button" onClick={close}>
              Go back
            </button>
            <button
              className="button button-primary"
              type="button"
              disabled={busy || stale}
              onClick={() => void save()}
            >
              Save always-allow rule
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}

export function AlwaysAllowRules({
  api,
  value,
  onChanged,
}: {
  api: Api;
  value: { revision: number; policy: Policy };
  onChanged: () => Promise<void>;
}) {
  const [details, setDetails] = useState<Record<string, Action | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const rules = (value.policy.rules ?? []).filter((rule) => rule.exact);
  if (rules.length === 0 && !status && !error) return null;
  const inspect = async (id: string) => {
    try {
      const { action } = await api<{ action: Action | null }>(
        '/v1/policy/always-allow/' + encodeURIComponent(id),
      );
      setDetails((current) => ({ ...current, [id]: action }));
    } catch (cause) {
      setError(message(cause, 'The rule details could not be loaded.'));
    }
  };
  const revoke = async (id: string) => {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api(
        `/v1/policy/always-allow/${encodeURIComponent(id)}/revoke`,
        post({ expectedRevision: value.revision }),
      );
      setStatus('Rule revoked. That action needs approval again unless another rule allows it.');
      await onChanged();
    } catch (cause) {
      setError(message(cause, 'The rule could not be revoked.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="policy-controls always-allow-rules" aria-labelledby="always-allow-title">
      <h3 id="always-allow-title">Always-allow rules</h3>
      {status && <p role="status">{status}</p>}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <ul>
        {rules.map((rule) => (
          <li key={rule.id}>
            <p>
              <strong>
                {rule.agentId}: {rule.category} {rule.operation}
              </strong>{' '}
              <code>{visible(rule.exact!.resourceScope)}</code>
              <br />
              Rule {rule.id}, from request {rule.exact!.requestId}
            </p>
            <details
              className="details"
              onToggle={(event) => event.currentTarget.open && void inspect(rule.id)}
            >
              <summary>Exact action</summary>
              {details[rule.id] ? (
                <div className="confirm-summary">
                  <ExactAction action={details[rule.id]!} />
                </div>
              ) : (
                <p role="status">
                  {details[rule.id] === null
                    ? 'No saved request matches this rule. Revoke it if you do not recognize it.'
                    : 'Loading the exact action…'}
                </p>
              )}
            </details>
            <button
              type="button"
              className="button button-danger-outline"
              aria-label={`Revoke rule ${rule.id}`}
              disabled={busy}
              onClick={() => void revoke(rule.id)}
            >
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
