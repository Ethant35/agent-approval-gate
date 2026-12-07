// Author: Ethan. Safe, short summaries of pending approvals for desktop notifications.
// A notification is shown outside the app, on the lock screen and in Notification
// Center. It must never carry file contents, command arguments, HTTP bodies, query
// strings, credentials or approval tokens. Only fixed labels and the last path
// segment, executable name or host name are used.
import path from 'node:path';

export type PendingNoticeSource = {
  id: string;
  agentId: string;
  category: string;
  operation: string;
  path?: string | null;
  executable?: string | null;
  url?: string | null;
  method?: string | null;
  runner?: string | null;
  createdAt: string;
  expiresAt: string;
};

export type PendingNotice = {
  id: string;
  agentId: string;
  summary: string;
  workspace: string;
  createdAt: string;
  expiresAt: string;
};

const MAX_NAME = 60;

// Remove control, format (bidirectional overrides, zero-width) and line characters so a
// name cannot fake extra notification lines or reorder the visible text.
export function displayName(value: string, limit = MAX_NAME): string {
  const clean = value
    .replace(/[\s\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/ +/g, ' ')
    .trim();
  const chars = Array.from(clean);
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : clean;
}

const lastSegment = (value: string | null | undefined) =>
  value ? displayName(path.posix.basename(value.replace(/\/+$/, ''))) : '';

function hostName(value: string | null | undefined) {
  if (!value) return '';
  try {
    return displayName(new URL(value).hostname);
  } catch {
    return '';
  }
}

export function noticeSummary(source: PendingNoticeSource): string {
  if (source.category === 'filesystem') {
    const verb = source.operation === 'write' ? 'Write' : 'Read';
    const name = lastSegment(source.path);
    return name ? `${verb} file ${name}` : `${verb} file`;
  }
  if (source.category === 'shell') {
    const name = lastSegment(source.executable);
    return name ? `Run command ${name}` : 'Run command';
  }
  if (source.category === 'http') {
    const method = source.method === 'POST' ? 'POST' : 'GET';
    const host = hostName(source.url);
    return host ? `HTTP ${method} to ${host}` : `HTTP ${method} request`;
  }
  const runner = source.runner ? displayName(source.runner) : '';
  return runner ? `Launch subagent ${runner}` : 'Launch subagent';
}

export function pendingNotice(source: PendingNoticeSource, workspace: string): PendingNotice {
  return {
    id: source.id,
    agentId: displayName(source.agentId),
    summary: noticeSummary(source),
    workspace: lastSegment(workspace) || displayName(workspace),
    createdAt: source.createdAt,
    expiresAt: source.expiresAt,
  };
}
