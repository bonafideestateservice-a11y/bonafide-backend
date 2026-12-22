import { NextFunction, Request, Response } from "express";
import { ApiError, HttpStatusCode, NotFoundError } from "../../../../../exceptions";
import { logger } from "../../../../../utils/logger";
import { getVerificationRequestForAdmin } from "../../services/database/verification-request";

/** One verification request for the admin detail view. */
export const getVerificationRequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const request = await getVerificationRequestForAdmin(req.params.id);

    if (!request) return next(new NotFoundError("Verification request not found."));

    const { user, agentAssignment, verificationPlan, transactions, reports } = request;
    const latestQuote = request.premiumQuotes[0];

    res.status(HttpStatusCode.OK).json({
      id: request.id,
      status: request.status,
      quote: latestQuote
        ? {
            id: latestQuote.id,
            status: latestQuote.status,
            quoteUsdCents: latestQuote.quoteUsdCents,
            quoteNgnKobo: latestQuote.quoteNgnKobo,
            scopeSummary: latestQuote.scopeSummary,
            expiresAt: latestQuote.expiresAt,
            ngnConversionRate: latestQuote.usdToNgnRate?.toString() ?? null,
            intendedUse: request.intendedUse,
            notes: request.additionalNote,
          }
        : null,
      client: {
        id: user.id,
        name: user.fullName,
        email: user.email,
        phone: user.phone,
        avatarUrl: user.profilePhoto,
      },
      verificationType: request.verificationType.name,
      plan: verificationPlan,
      details: request.details,
      agent: agentAssignment
        ? { ...agentAssignment.agent, assignmentStatus: agentAssignment.status }
        : null,
      payments: transactions,
      reports: reports.map(({ agent, ...report }) => ({ ...report, agentName: agent.name })),
      createdAt: request.createdAt,
    });
  } catch (error) {
    logger.error(`Error getting verification request: ${error}`);
    next(new ApiError(HttpStatusCode.INTERNAL_SERVER, "Internal server error."));
  }
};
