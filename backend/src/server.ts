import { app } from "./app";
import { serverConfig } from "./config/env";
import { sql } from "./config/database";
import { logger } from "./config/logger";
import { apiRoutes } from "./routes/index";
import { VerificationQueueService } from "./queues/verification.queue";
import { MarksReconciliationService } from "./jobs/reconciliation.job";
import { validateVaultKeyConfig } from "./modules/security/cryptoVault";
import { TokenBlacklistService } from "./modules/security/tokenBlacklist";
import { PersistentRateLimiter } from "./modules/security/persistentRateLimiter";

// Fail fast in production if VAULT_ENCRYPTION_KEY is missing or malformed
validateVaultKeyConfig();

const listener = app.listen(serverConfig.port, serverConfig.host, () => {
  logger.info(
    `Handover REST API Server running on http://${serverConfig.host}:${serverConfig.port}`,
    {
      port: serverConfig.port,
      host: serverConfig.host,
      env: serverConfig.nodeEnv,
      trustProxyHops: serverConfig.trustProxyHops,
      endpoints: apiRoutes.length + 1,
    },
  );

  const schedulersEnabled = process.env["ENABLE_SCHEDULERS"] !== "false";

  if (schedulersEnabled) {
    // Boot-time recovery: reset any orphaned jobs from previous crashes and resume ready retries
    VerificationQueueService.recoverStaleJobs()
      .then(async (recovered) => {
        if (recovered > 0) {
          logger.info(`Verification Queue: Recovered ${recovered} orphaned processing job(s).`);
        }
        if (recovered > 0 || (await VerificationQueueService.hasReadyPendingJobs())) {
          VerificationQueueService.startWorkerPool();
        }
      })
      .catch((err) => logger.error(`Failed to recover stale verification jobs: ${err}`));

    // Start advisory-locked background queue recovery, reconciliation, blacklist pruning, and rate-limit/session pruning
    VerificationQueueService.startScheduledRecovery(5 * 60 * 1000);
    MarksReconciliationService.startScheduledReconciliation(3600000);
    TokenBlacklistService.startScheduledPruning(
      parseInt(process.env["TOKEN_BLACKLIST_PRUNE_INTERVAL_MS"] || "900000", 10),
    );
    PersistentRateLimiter.startScheduledPruning(30 * 60 * 1000);
  } else {
    logger.info("Background schedulers disabled via ENABLE_SCHEDULERS=false");
  }
});

listener.requestTimeout = 30000;

listener.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    logger.error(`Port ${serverConfig.port} is already in use by another active server process.`);
  } else {
    logger.error(`Server listener error: ${err.message}`);
  }
});

let isShuttingDown = false;

const shutdown = (signal: string, exitCode = 0) => {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info(`Received ${signal}, shutting down gracefully...`);
  VerificationQueueService.stopAcceptingJobs();
  VerificationQueueService.stopScheduledRecovery();
  MarksReconciliationService.stopScheduledReconciliation();
  TokenBlacklistService.stopScheduledPruning();
  PersistentRateLimiter.stopScheduledPruning();

  const hardTimeout = setTimeout(() => {
    logger.error("Graceful shutdown timed out; forcing process exit.");
    process.exit(1);
  }, 20_000);
  if (typeof hardTimeout.unref === "function") {
    hardTimeout.unref();
  }

  listener.close(async () => {
    try {
      const drained = await VerificationQueueService.drainActiveWorkers(15_000);
      if (!drained) {
        logger.warn("Verification worker pool did not fully drain within timeout", {
          remainingWorkers: VerificationQueueService.getActiveWorkerCount(),
        });
      }
      if (typeof sql.end === "function") {
        await sql.end({ timeout: 5 });
      }
    } catch (err) {
      logger.warn("Error closing resources during shutdown", {
        reason: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(hardTimeout);
      process.exit(exitCode);
    }
  });

  if (typeof listener.closeIdleConnections === "function") {
    listener.closeIdleConnections();
  }
};

process.on("SIGTERM", () => shutdown("SIGTERM", 0));
process.on("SIGINT", () => shutdown("SIGINT", 0));
process.on("unhandledRejection", (reason) => {
  logger.error(
    "Unhandled promise rejection",
    reason instanceof Error ? reason : new Error(String(reason)),
  );
  shutdown("unhandledRejection", 1);
});
process.on("uncaughtException", (err) => {
  logger.error("Uncaught exception", err);
  shutdown("uncaughtException", 1);
});
