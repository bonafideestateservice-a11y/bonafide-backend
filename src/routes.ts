import { Router, Request, Response } from "express";
import clientAuthenticationRoutes from "./api/client/authentication";
import clientVerificationRoutes from "./api/client/verification";
import clientPropertyRoutes from "./api/client/properties";
import clientNotificationRoutes from "./api/client/notifications";
import adminAuthenticationRoutes from "./api/admin/authentication";
import adminDashboardRoutes from "./api/admin/dashboard";
import adminVerificationRoutes from "./api/admin/verification";
import authRoutes from "./api/auth";
import webhookRoutes from "./api/webhooks";
import { prismaClient } from "./utils/prisma";
import { logger } from "./utils/logger";

const router = Router();

const healthCheckHandler = async (_req: Request, res: Response) => {
  const uptime = process.uptime();

  try {
    await prismaClient.$queryRaw`SELECT 1`;
    res.status(200).json({ status: "ok", data: { uptime, database: "connected" } });
  } catch (error) {
    logger.error(`Healthcheck database query failed: ${error}`);
    res.status(503).json({ status: "error", data: { uptime, database: "unavailable" } });
  }
};

router.get("/healthcheck", healthCheckHandler);
router.use("/:version/auth", authRoutes);
router.use("/:version/client", clientAuthenticationRoutes);
router.use("/:version/client", clientVerificationRoutes);
router.use("/:version/client", clientPropertyRoutes);
router.use("/:version/client", clientNotificationRoutes);
router.use("/:version/admin", adminAuthenticationRoutes);
router.use("/:version/admin", adminDashboardRoutes);
router.use("/:version/admin", adminVerificationRoutes);
router.use("/:version/webhook", webhookRoutes);

export default router;
