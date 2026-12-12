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

  // Boot-time recovery: reset any orphaned jobs from previous crashes
  VerificationQueueService.recoverStaleJobs()
    .then((recovered) => {
      if (recovered > 0) {
        logger.info(`Verification Queue: Recovered ${recovered} orphaned processing job(s).`);
      }
    })
    .catch((err) => logger.error(`Failed to recover stale verification jobs: ${err}`));

  // Start background queue recovery, reconciliation, blacklist pruning, and rate-limit/session pruning
  VerificationQueueService.startScheduledRecovery(5 * 60 * 1000);
  MarksReconciliationService.startScheduledReconciliation(3600000);
  TokenBlacklistService.startScheduledPruning(
    parseInt(process.env["TOKEN_BLACKLIST_PRUNE_INTERVAL_MS"] || "900000", 10),
  );
  PersistentRateLimiter.startScheduledPruning(30 * 60 * 1000);
});

listener.requestTimeout = 30000;

listener.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    logger.error(`Port ${serverConfig.port} is already in use by another active server process.`);
  } else {
    logger.error(`Server listener error: ${err.message}`);
  }
});

const shutdown = (signal: string) => {
  logger.info(`Received ${signal}, shutting down gracefully...`);
  VerificationQueueService.stopScheduledRecovery();
  MarksReconciliationService.stopScheduledReconciliation();
  TokenBlacklistService.stopScheduledPruning();
  PersistentRateLimiter.stopScheduledPruning();
  listener.close(async () => {
    try {
      if (typeof sql.end === "function") {
        await sql.end({ timeout: 5 });
      }
    } catch (err) {
      logger.warn("Error closing Postgres pool during shutdown", {
        reason: err instanceof Error ? err.message : String(err),
      });
    } finally {
      process.exit(0);
    }
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
