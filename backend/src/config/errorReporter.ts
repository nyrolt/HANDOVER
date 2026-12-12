export interface ErrorReportEvent {
  error: Error;
  message: string;
  requestId?: string | undefined;
  context: Record<string, unknown>;
  timestamp: string;
}

export interface ErrorReporter {
  captureException(event: ErrorReportEvent): void | Promise<void>;
}

let activeReporter: ErrorReporter | null = null;

/**
 * Registers an optional dependency-free error reporting sink (e.g. Sentry, OTel, webhook).
 * Pass null to detach the sink.
 */
export function setErrorReporter(reporter: ErrorReporter | null): void {
  activeReporter = reporter;
}

export function getErrorReporter(): ErrorReporter | null {
  return activeReporter;
}

export function reportException(
  error: Error,
  message: string,
  context: Record<string, unknown> = {},
  requestId?: string,
): void {
  if (!activeReporter) return;
  try {
    const res = activeReporter.captureException({
      error,
      message,
      requestId,
      context,
      timestamp: new Date().toISOString(),
    });
    if (res && typeof (res as Promise<void>).catch === "function") {
      void (res as Promise<void>).catch(() => {});
    }
  } catch {
    // Error reporter failures must never crash application code
  }
}
