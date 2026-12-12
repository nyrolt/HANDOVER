import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";

export interface RequestContext {
  requestId: string;
  userId?: string | undefined;
  role?: string | undefined;
  institutionId?: string | undefined;
}

const requestStorage = new AsyncLocalStorage<RequestContext>();

const VALID_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function sanitizeInboundRequestId(raw: unknown): string {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    if (VALID_REQUEST_ID_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return `req_${crypto.randomUUID().slice(0, 12)}`;
}

export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return requestStorage.run(ctx, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return requestStorage.getStore();
}

export function setRequestActor(actor: {
  userId?: string | undefined;
  role?: string | undefined;
  institutionId?: string | undefined;
}): void {
  const store = requestStorage.getStore();
  if (!store) return;
  if (actor.userId !== undefined) store.userId = actor.userId;
  if (actor.role !== undefined) store.role = actor.role;
  if (actor.institutionId !== undefined) store.institutionId = actor.institutionId;
}
