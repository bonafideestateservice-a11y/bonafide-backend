import { appEvents, AppEventTypes } from "../../../events";
import {
  PaymentStatus,
  PaymentProvider,
  PaystackSubscriptionStatus,
  Prisma,
  StripeSubscriptionStatus,
  TransactionPurpose,
  VERIFICATION_FREQUENCY,
  VerificationStatus,
} from "@prisma/client";
import { prismaClient } from "../../../utils/prisma";

/**
 * Status rules shared by the payment webhooks, agent assignment and report submission.
 * See docs/recurring-verifications-plan.md for the full lifecycle.
 *
 * A "paid period" is a successful transaction. It is reported once a report points at it
 * (VerificationReport.transactionId).
 */

type Db = Prisma.TransactionClient | typeof prismaClient;

/** Statuses a successful payment may move to SUBMITTED. Never IN_PROGRESS: that work is paid. */
export const PAYABLE_STATUSES: VerificationStatus[] = [
  VerificationStatus.DRAFT,
  VerificationStatus.PENDING_PAYMENT,
  VerificationStatus.PAYMENT_FAILED,
  VerificationStatus.AWAITING_RENEWAL,
];

/** Statuses a failed payment may move to PAYMENT_FAILED. */
export const PAYMENT_DUE_STATUSES: VerificationStatus[] = [
  VerificationStatus.PENDING_PAYMENT,
  VerificationStatus.AWAITING_RENEWAL,
];

const ENDED_PAYSTACK_STATUSES: PaystackSubscriptionStatus[] = [
  PaystackSubscriptionStatus.NON_RENEWING,
  PaystackSubscriptionStatus.DISABLED,
  PaystackSubscriptionStatus.EXPIRED,
];

/** The oldest paid period with no report yet, or null. */
export const findUnreportedPaidTransaction = (db: Db, verificationRequestId: string) =>
  db.transaction.findFirst({
    where: { verificationRequestId, status: PaymentStatus.SUCCESS, report: null },
    orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });

export const isRecurringRequest = async (db: Db, verificationRequestId: string) => {
  const request = await db.verificationRequest.findUnique({
    where: { id: verificationRequestId },
    select: { verificationPlan: { select: { frequency: true } } },
  });
  const frequency = request?.verificationPlan?.frequency;

  return !!frequency && frequency !== VERIFICATION_FREQUENCY.ONE_TIME;
};

/** True when no further renewals will be charged. */
export const hasSubscriptionEnded = async (db: Db, verificationRequestId: string) => {
  const request = await db.verificationRequest.findUnique({
    where: { id: verificationRequestId },
    select: {
      paystackSubscription: { select: { status: true } },
      stripeSubscription: { select: { status: true } },
    },
  });

  if (!request) return false;

  const { paystackSubscription, stripeSubscription } = request;

  if (paystackSubscription) return ENDED_PAYSTACK_STATUSES.includes(paystackSubscription.status);

  if (stripeSubscription) return stripeSubscription.status === StripeSubscriptionStatus.INACTIVE;

  return false;
};

/** Where a recurring request goes once its current period is reported. */
export const nextStatusAfterRecurringReport = async (
  db: Db,
  verificationRequestId: string,
): Promise<VerificationStatus> => {
  if (await findUnreportedPaidTransaction(db, verificationRequestId)) {
    return VerificationStatus.SUBMITTED;
  }

  if (await hasSubscriptionEnded(db, verificationRequestId)) {
    return VerificationStatus.COMPLETED;
  }

  return VerificationStatus.AWAITING_RENEWAL;
};

/** A payment succeeded: the request needs an agent, unless one is already working. */
export const markRequestPaid = (db: Db, verificationRequestId: string) =>
  db.verificationRequest.updateMany({
    where: { id: verificationRequestId, status: { in: PAYABLE_STATUSES } },
    data: { status: VerificationStatus.SUBMITTED },
  });

/**
 * Emails the client when markRequestPaymentFailed has just moved the request to
 * PAYMENT_FAILED. A count of 0 means it already was (or wasn't due), so nothing is sent twice.
 */
export const announcePaymentFailed = (result: { count: number }, verificationRequestId: string) => {
  if (result.count > 0) appEvents.emit(AppEventTypes.PAYMENT_FAILED, { verificationRequestId });
};

/** Emails the client that their recurring plan was cancelled or ended. */
export const announceSubscriptionEnded = (verificationRequestId: string) =>
  appEvents.emit(AppEventTypes.SUBSCRIPTION_ENDED, { verificationRequestId });

/** A due payment failed. Requests already being worked on are left alone. */
export const markRequestPaymentFailed = (db: Db, verificationRequestId: string) =>
  db.verificationRequest.updateMany({
    where: { id: verificationRequestId, status: { in: PAYMENT_DUE_STATUSES } },
    data: { status: VerificationStatus.PAYMENT_FAILED },
  });

/**
 * A subscription renewal charge failed. The first time each invoice fails, it is recorded as a
 * FAILED transaction (providerRef = the invoice) and the client is emailed, whatever the
 * request's status, so they can fix their card before the provider stops retrying. Retries of
 * the same invoice change nothing. The request becomes PAYMENT_FAILED only if it was waiting
 * for this payment; work in progress is left alone.
 */
export const recordFailedRenewal = async (params: {
  verificationRequestId: string;
  providerRef: string;
  amountInCents: number;
  currency: string;
  provider?: PaymentProvider;
  providerPriceVersionId?: string;
  stripeSubscriptionId?: string;
  pricingSnapshot?: Prisma.InputJsonValue;
}) => {
  const {
    verificationRequestId,
    providerRef,
    amountInCents,
    currency,
    provider,
    providerPriceVersionId,
    stripeSubscriptionId,
    pricingSnapshot,
  } = params;

  if (await prismaClient.transaction.findUnique({ where: { providerRef } })) return;

  try {
    await prismaClient.$transaction(async (tx) => {
      await tx.transaction.create({
        data: {
          verificationRequestId,
          amountInCents,
          currency,
          method: "CARD",
          status: PaymentStatus.FAILED,
          providerRef,
          ...(provider
            ? {
                provider,
                purpose: TransactionPurpose.RENEWAL,
                providerPriceVersionId,
                stripeSubscriptionId,
                pricingSnapshot,
              }
            : {}),
        },
      });
      await markRequestPaymentFailed(tx, verificationRequestId);
    });
  } catch (error) {
    // Another delivery of the same failure recorded it first.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;

    throw error;
  }

  appEvents.emit(AppEventTypes.PAYMENT_FAILED, { verificationRequestId });
};

/**
 * The subscription ended: complete the request if every paid period is reported. Requests
 * still in progress are completed by report submission instead.
 */

export const completeRequestIfFinished = async (db: Db, verificationRequestId: string) => {
  if (await findUnreportedPaidTransaction(db, verificationRequestId)) return { count: 0 };

  return db.verificationRequest.updateMany({
    where: {
      id: verificationRequestId,
      status: { in: [VerificationStatus.AWAITING_RENEWAL, VerificationStatus.PAYMENT_FAILED] },
      reports: { some: {} },
    },
    data: { status: VerificationStatus.COMPLETED },
  });
};
