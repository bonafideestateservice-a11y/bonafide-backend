import {
  AgentAssignmentStatus,
  DocumentType,
  Prisma,
  ReportReviewStatus,
  VerificationTierCode,
  VerificationStatus,
} from "@prisma/client";
import { appEvents, AppEventTypes } from "../../../../../events";
import { prismaClient } from "../../../../../utils/prisma";
import { logger } from "../../../../../utils/logger";
import {
  toVerificationReportChecklist,
  verificationReportChecklistLabels,
} from "../../../../services/verification-report-checklist";
import {
  getMissingVerificationReportFields,
  getVerificationReportSections,
  isVerificationReportSectionComplete,
} from "../../../../services/verification-report-sections";
import {
  createVerificationReportFindings,
  createVerificationReportSummary,
} from "../../../../services/client-verification-report";
import {
  isRecurringRequest,
  nextStatusAfterRecurringReport,
} from "../../../../services/database/verification-lifecycle";

export interface AgentReportsFilter {
  reviewStatus?: "ALL" | "APPROVED" | "REVISION_REQUESTED";
  search?: string;
}

export type AgentReportSummary = Prisma.VerificationReportGetPayload<{
  select: {
    id: true;
    generatedAt: true;
    reviewStatus: true;
    rating: true;
    reportUrl: true;
    checklistItems: {
      select: {
        sortOrder: true;
        status: true;
      };
      orderBy: { sortOrder: "asc" };
    };
    media: {
      where: { documentType: "REPORT_DOCUMENT" };
      select: {
        id: true;
        url: true;
        fileName: true;
        fileType: true;
        fileSizeBytes: true;
      };
      take: 1;
    };
    verificationRequest: {
      select: {
        details: true;
        user: { select: { fullName: true } };
        verificationType: { select: { name: true } };
      };
    };
  };
}>;

export const getAgentReports = async (
  agentId: string,
  { reviewStatus = "ALL", search = "" }: AgentReportsFilter = {},
): Promise<AgentReportSummary[]> => {
  try {
    const normalizedSearch = search.trim();
    const statusFilter = reviewStatus === "ALL" ? undefined : (reviewStatus as ReportReviewStatus);

    return await prismaClient.verificationReport.findMany({
      where: {
        submittedByAgentId: agentId,
        ...(statusFilter ? { reviewStatus: statusFilter } : {}),
        ...(normalizedSearch
          ? {
              OR: [
                {
                  verificationRequest: {
                    user: {
                      fullName: {
                        contains: normalizedSearch,
                        mode: "insensitive",
                      },
                    },
                  },
                },
                {
                  verificationRequest: {
                    verificationType: {
                      name: {
                        contains: normalizedSearch,
                        mode: "insensitive",
                      },
                    },
                  },
                },
                {
                  verificationRequest: {
                    details: {
                      path: ["propertyAddress"],
                      string_contains: normalizedSearch,
                    },
                  },
                },
                {
                  verificationRequest: {
                    details: {
                      path: ["constructionAddress"],
                      string_contains: normalizedSearch,
                    },
                  },
                },
                {
                  verificationRequest: {
                    details: {
                      path: ["businessAddress"],
                      string_contains: normalizedSearch,
                    },
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: { generatedAt: "desc" },
      select: {
        id: true,
        generatedAt: true,
        reviewStatus: true,
        rating: true,
        reportUrl: true,
        checklistItems: {
          select: { sortOrder: true, status: true },
          orderBy: { sortOrder: "asc" },
        },
        media: {
          where: { documentType: DocumentType.REPORT_DOCUMENT },
          select: { id: true, url: true, fileName: true, fileType: true, fileSizeBytes: true },
          take: 1,
        },
        verificationRequest: {
          select: {
            details: true,
            user: { select: { fullName: true } },
            verificationType: { select: { name: true } },
          },
        },
      },
    });
  } catch (error) {
    logger.error(`Error fetching agent reports agentId=${agentId} ${error}`);
    throw error;
  }
};

export const getAgentVerificationRequestReport = async (
  agentId: string,
  verificationRequestId: string,
) => {
  try {
    return await prismaClient.verificationReport.findFirst({
      where: {
        submittedByAgentId: agentId,
        verificationRequestId,
      },
      orderBy: { generatedAt: "desc" },
      include: {
        media: { where: { documentType: DocumentType.REPORT_DOCUMENT } },
        checklistItems: {
          orderBy: { sortOrder: "asc" },
          include: { media: true },
        },
        verificationRequest: {
          include: {
            verificationType: true,
            user: true,
          },
        },
        agent: true,
      },
    });
  } catch (error) {
    logger.error(
      `Error fetching agent report requestId=${verificationRequestId} agentId=${agentId} ${error}`,
    );
    throw error;
  }
};

export type SubmitAgentReportResult =
  | {
      kind: "INCOMPLETE_CHECKLIST";
      progressPercent: number;
      remainingItems: string[];
    }
  | {
      kind: "INCOMPLETE_REPORT_DATA";
      progressPercent: number;
      remainingFields: string[];
    }
  | {
      kind: "INCOMPLETE_SITE_VISITS";
      progressPercent: number;
      remainingSiteVisits: number;
    }
  | {
      kind: "SUBMITTED";
      id: string;
      reviewStatus: ReportReviewStatus;
      generatedAt: Date;
      reportDocument: {
        id: string;
        url: string;
        fileName: string;
        fileType: string;
        fileSizeBytes: number;
      };
    };

export interface AgentReportDocumentData {
  url: string;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
}

/**
 * Submit the report for an assignment's period. The report records the period's payment, the
 * agent's notes and the checklist, so it outlives the assignment.
 * - One-time requests: the assignment becomes REPORT_SUBMITTED and the request COMPLETED.
 * - Recurring requests: the assignment is deleted and the request waits for the next period
 *   (SUBMITTED if it's already paid, AWAITING_RENEWAL otherwise, COMPLETED if the
 *   subscription has ended).
 */
export const submitAgentAssignmentReport = async (
  agentId: string,
  assignmentId: string,
  reportDocument: AgentReportDocumentData,
): Promise<SubmitAgentReportResult | null> => {
  try {
    let uploadedReport: { reportId: string; verificationRequestId: string } | undefined;
    const result = await prismaClient.$transaction(
      async (transaction) => {
        const assignment = await transaction.agentAssignment.findFirst({
          where: { id: assignmentId, agentId },
          select: {
            id: true,
            verificationRequestId: true,
            transactionId: true,
            additionalNotes: true,
            transaction: {
              select: {
                subscriptionPeriod: {
                  select: {
                    id: true,
                    periodStart: true,
                    periodEnd: true,
                    requiredSiteVisits: true,
                    completedSiteVisits: true,
                  },
                },
              },
            },
            checklistItems: {
              select: {
                label: true,
                sortOrder: true,
                sectionKey: true,
                result: true,
                status: true,
                media: {
                  select: {
                    url: true,
                    fileName: true,
                    fileType: true,
                    fileSizeBytes: true,
                  },
                  orderBy: { createdAt: "asc" },
                },
              },
              orderBy: { sortOrder: "asc" },
            },
            verificationRequest: {
              select: {
                verificationTierId: true,
                verificationTier: {
                  select: { id: true, name: true, code: true, description: true, features: true },
                },
                monitoringPlanId: true,
                monitoringPlan: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                    description: true,
                    intervalCount: true,
                    checksPerPeriod: true,
                    reportsPerPeriod: true,
                  },
                },
                recurringConsent: true,
                premiumQuotes: {
                  where: { status: "ACCEPTED" },
                  orderBy: { acceptedAt: "desc" },
                  take: 1,
                  select: {
                    scopeSummary: true,
                    quoteUsdCents: true,
                    quoteNgnKobo: true,
                  },
                },
              },
            },
          },
        });

        if (!assignment) return null;

        const period = assignment.transaction?.subscriptionPeriod;

        if (
          period &&
          period.requiredSiteVisits > 0 &&
          period.completedSiteVisits < period.requiredSiteVisits
        ) {
          const remainingSiteVisits = period.requiredSiteVisits - period.completedSiteVisits;
          const progressPercent = Math.round(
            (period.completedSiteVisits / period.requiredSiteVisits) * 100,
          );

          return {
            kind: "INCOMPLETE_SITE_VISITS" as const,
            progressPercent,
            remainingSiteVisits,
          };
        }

        const totalItems = assignment.checklistItems.length;
        const completedItems = assignment.checklistItems.filter(
          (item) => item.status === "COMPLETE",
        ).length;
        const progressPercent = totalItems ? Math.round((completedItems / totalItems) * 100) : 0;
        const remainingItems = totalItems
          ? assignment.checklistItems
              .filter((item) => item.status !== "COMPLETE")
              .map((item) => item.label)
          : [...verificationReportChecklistLabels];

        if (remainingItems.length > 0) {
          return { kind: "INCOMPLETE_CHECKLIST" as const, progressPercent, remainingItems };
        }

        const { verificationRequestId } = assignment;
        const tier = assignment.verificationRequest.verificationTier;
        const tierSnapshot = tier ? { id: tier.id, code: tier.code, name: tier.name } : null;
        const checklistItems = assignment.checklistItems.map((item) => ({
          label: item.label,
          status: item.status,
          sortOrder: item.sortOrder,
          sectionKey: item.sectionKey,
          result: item.result,
          media: item.media,
        }));
        const reportSummary = createVerificationReportSummary(tier?.name, checklistItems);
        const reportFindings = createVerificationReportFindings(tierSnapshot, checklistItems);
        const packageScopeSnapshot: Prisma.InputJsonObject = {
          ...(tier
            ? {
                tier: {
                  id: tier.id,
                  code: tier.code,
                  name: tier.name,
                  description: tier.description,
                  features: tier.features,
                },
              }
            : {}),
          ...(assignment.verificationRequest.monitoringPlan
            ? {
                monitoringPlan: {
                  id: assignment.verificationRequest.monitoringPlan.id,
                  code: assignment.verificationRequest.monitoringPlan.code,
                  name: assignment.verificationRequest.monitoringPlan.name,
                  description: assignment.verificationRequest.monitoringPlan.description,
                  intervalCount: assignment.verificationRequest.monitoringPlan.intervalCount,
                  checksPerPeriod: assignment.verificationRequest.monitoringPlan.checksPerPeriod,
                  reportsPerPeriod: assignment.verificationRequest.monitoringPlan.reportsPerPeriod,
                },
              }
            : {}),
          ...(assignment.verificationRequest.premiumQuotes[0]
            ? {
                quote: {
                  scopeSummary: assignment.verificationRequest.premiumQuotes[0].scopeSummary,
                  amountUsdCents: assignment.verificationRequest.premiumQuotes[0].quoteUsdCents,
                  amountNgnKobo: assignment.verificationRequest.premiumQuotes[0].quoteNgnKobo,
                },
              }
            : {}),
          ...(period
            ? {
                period: {
                  id: period.id,
                  periodStart: period.periodStart.toISOString(),
                  periodEnd: period.periodEnd.toISOString(),
                  requiredSiteVisits: period.requiredSiteVisits,
                  completedSiteVisits: period.completedSiteVisits,
                },
              }
            : {}),
        };
        const reportSelect = { id: true, reviewStatus: true, generatedAt: true } as const;
        const existingReport = assignment.transactionId
          ? await transaction.verificationReport.findUnique({
              where: { transactionId: assignment.transactionId },
              select: reportSelect,
            })
          : await transaction.verificationReport.findFirst({
              where: { verificationRequestId, transactionId: null },
              select: reportSelect,
            });

        const generatedAt = new Date();
        const report =
          existingReport ??
          (await transaction.verificationReport.create({
            data: {
              verificationRequest: { connect: { id: verificationRequestId } },
              agent: { connect: { id: agentId } },
              ...(assignment.transactionId
                ? { transaction: { connect: { id: assignment.transactionId } } }
                : {}),
              ...(assignment.verificationRequest.verificationTierId
                ? {
                    verificationTier: {
                      connect: { id: assignment.verificationRequest.verificationTierId },
                    },
                    tierNameSnapshot: tier?.name ?? null,
                  }
                : {}),
              packageScopeSnapshot,
              summary: reportSummary,
              findings: reportFindings,
              additionalNotes: assignment.additionalNotes,
              reportUrl: reportDocument.url,
              reviewStatus: ReportReviewStatus.APPROVED,
              generatedAt,
            },
            select: reportSelect,
          }));

        if (!existingReport) {
          uploadedReport = { reportId: report.id, verificationRequestId };
        } else {
          await transaction.verificationReport.update({
            where: { id: report.id },
            data: {
              reportUrl: reportDocument.url,
              verificationTierId: assignment.verificationRequest.verificationTierId,
              tierNameSnapshot: tier?.name ?? null,
              packageScopeSnapshot,
              summary: reportSummary,
              findings: reportFindings,
              reviewStatus: ReportReviewStatus.APPROVED,
            },
          });
        }

        await transaction.document.deleteMany({
          where: {
            verificationReportId: report.id,
            documentType: DocumentType.REPORT_DOCUMENT,
          },
        });
        const savedReportDocument = await transaction.document.create({
          data: {
            verificationRequestId,
            verificationReportId: report.id,
            documentType: DocumentType.REPORT_DOCUMENT,
            ...reportDocument,
          },
          select: {
            id: true,
            url: true,
            fileName: true,
            fileType: true,
            fileSizeBytes: true,
          },
        });

        await transaction.verificationChecklistItem.updateMany({
          where: { agentAssignmentId: assignment.id },
          data: { reportId: report.id },
        });

        if (await isRecurringRequest(transaction, verificationRequestId)) {
          await transaction.agentAssignment.delete({ where: { id: assignment.id } });
          await transaction.verificationRequest.update({
            where: { id: verificationRequestId },
            data: {
              status: await nextStatusAfterRecurringReport(transaction, verificationRequestId),
            },
          });
        } else {
          await transaction.agentAssignment.update({
            where: { id: assignment.id },
            data: {
              status: AgentAssignmentStatus.REPORT_SUBMITTED,
              completedAt: existingReport ? undefined : generatedAt,
            },
          });
          await transaction.verificationRequest.updateMany({
            where: { id: verificationRequestId, status: { not: VerificationStatus.CANCELLED } },
            data: { status: VerificationStatus.COMPLETED },
          });
        }

        return {
          kind: "SUBMITTED" as const,
          id: report.id,
          reviewStatus: ReportReviewStatus.APPROVED,
          generatedAt: report.generatedAt ?? generatedAt,
          reportDocument: savedReportDocument,
        };
      },
      { maxWait: 5000, timeout: 20000 },
    );

    if (uploadedReport) {
      appEvents.emit(AppEventTypes.REPORT_UPLOADED, {
        ...uploadedReport,
        submittedByAgentId: agentId,
      });
    }

    return result;
  } catch (error) {
    logger.error(`Error submitting assignment report assignmentId=${assignmentId} ${error}`);
    throw error;
  }
};

export type AgentAssignmentReport = {
  client: {
    firstName: string;
    lastName: string;
    phone: string;
    email: string;
  };
  address: string;
  photos: { url: string; label: string }[];
  checklist: (
    | ReturnType<typeof toVerificationReportChecklist>[number]
    | {
        label: string;
        status: "PENDING" | "COMPLETE" | null;
        sectionKey: string;
        result: Prisma.JsonValue;
      }
  )[];
  additionalNotes: string;
  reportUrl: string | null;
  reportDocument: {
    id: string;
    url: string;
    fileName: string;
    fileType: string;
    fileSizeBytes: number;
  } | null;
};

type ReportViewSource = {
  details: Prisma.JsonValue;
  user: { fullName: string; phone: string | null; email: string };
  tierCode: VerificationTierCode | null;
  checklistItems: {
    label: string;
    sectionKey: string | null;
    result: Prisma.JsonValue;
    status: "PENDING" | "COMPLETE";
    sortOrder: number;
    media: { url: string }[];
  }[];
  additionalNotes: string | null;
  reportUrl: string | null;
  reportDocument: {
    id: string;
    url: string;
    fileName: string;
    fileType: string;
    fileSizeBytes: number;
  } | null;
};

const toReportView = (source: ReportViewSource): AgentAssignmentReport => {
  const names = source.user.fullName.trim().split(/\s+/);
  const address =
    typeof source.details === "object" && source.details !== null && !Array.isArray(source.details)
      ? (source.details as Record<string, unknown>).propertyAddress
      : "";

  return {
    client: {
      firstName: names[0] || "",
      lastName: names.slice(1).join(" "),
      phone: source.user.phone ?? "",
      email: source.user.email,
    },
    address: typeof address === "string" ? address : String(address ?? ""),
    photos: source.checklistItems.flatMap((item) =>
      item.media.map((media) => ({ url: media.url, label: item.label })),
    ),
    checklist: source.tierCode
      ? source.checklistItems.length > 0
        ? source.checklistItems.flatMap((item) =>
            item.sectionKey
              ? [
                  {
                    label: item.label,
                    status: item.status,
                    sectionKey: item.sectionKey,
                    result: item.result,
                  },
                ]
              : [],
          )
        : (getVerificationReportSections(source.tierCode) ?? []).map((section) => ({
            label: section.label,
            status: null,
            sectionKey: section.key,
            result: null,
          }))
      : toVerificationReportChecklist(source.checklistItems),
    additionalNotes: source.additionalNotes ?? "",
    reportUrl: source.reportUrl ?? source.reportDocument?.url ?? null,
    reportDocument: source.reportDocument,
  };
};

const reportChecklistSelect = {
  select: {
    label: true,
    sectionKey: true,
    result: true,
    status: true,
    sortOrder: true,
    media: { select: { url: true } },
  },
  orderBy: { sortOrder: "asc" },
} satisfies Prisma.VerificationChecklistItemFindManyArgs;

export const getAgentAssignmentReport = async (
  agentId: string,
  assignmentId: string,
): Promise<AgentAssignmentReport | null> => {
  try {
    const assignment = await prismaClient.agentAssignment.findFirst({
      where: { id: assignmentId, agentId },
      select: {
        additionalNotes: true,
        transaction: {
          select: {
            report: {
              select: {
                reportUrl: true,
                media: {
                  where: { documentType: DocumentType.REPORT_DOCUMENT },
                  select: {
                    id: true,
                    url: true,
                    fileName: true,
                    fileType: true,
                    fileSizeBytes: true,
                  },
                  take: 1,
                },
              },
            },
          },
        },
        verificationRequest: {
          select: {
            details: true,
            verificationTier: { select: { code: true } },
            user: { select: { fullName: true, phone: true, email: true } },
            reports: {
              select: {
                reportUrl: true,
                media: {
                  where: { documentType: DocumentType.REPORT_DOCUMENT },
                  select: {
                    id: true,
                    url: true,
                    fileName: true,
                    fileType: true,
                    fileSizeBytes: true,
                  },
                  take: 1,
                },
              },
              orderBy: { generatedAt: "desc" },
              take: 1,
            },
          },
        },
        checklistItems: reportChecklistSelect,
      },
    });

    if (!assignment) return null;

    return toReportView({
      details: assignment.verificationRequest.details,
      user: assignment.verificationRequest.user,
      tierCode: assignment.verificationRequest.verificationTier?.code ?? null,
      checklistItems: assignment.checklistItems,
      additionalNotes: assignment.additionalNotes,
      reportUrl:
        assignment.transaction?.report?.reportUrl ??
        assignment.verificationRequest.reports[0]?.reportUrl ??
        null,
      reportDocument:
        assignment.transaction?.report?.media[0] ??
        assignment.verificationRequest.reports[0]?.media[0] ??
        null,
    });
  } catch (error) {
    logger.error(`Error fetching assignment report assignmentId=${assignmentId} ${error}`);
    throw error;
  }
};

export type AgentReportDetail = AgentAssignmentReport & {
  id: string;
  verificationRequestId: string;
  generatedAt: Date | null;
  reviewStatus: ReportReviewStatus;
};

/**
 * One of the agent's own reports, by report ID. Unlike getAgentAssignmentReport this keeps
 * working after a recurring assignment is released, because the report holds its own notes
 * and checklist.
 */
export const getAgentReportById = async (
  agentId: string,
  reportId: string,
): Promise<AgentReportDetail | null> => {
  try {
    const report = await prismaClient.verificationReport.findFirst({
      where: { id: reportId, submittedByAgentId: agentId },
      select: {
        id: true,
        verificationRequestId: true,
        generatedAt: true,
        reviewStatus: true,
        reportUrl: true,
        additionalNotes: true,
        verificationTier: { select: { code: true } },
        checklistItems: reportChecklistSelect,
        media: {
          where: { documentType: DocumentType.REPORT_DOCUMENT },
          select: {
            id: true,
            url: true,
            fileName: true,
            fileType: true,
            fileSizeBytes: true,
          },
          take: 1,
        },
        verificationRequest: {
          select: {
            details: true,
            user: { select: { fullName: true, phone: true, email: true } },
          },
        },
      },
    });

    if (!report) return null;

    return {
      id: report.id,
      verificationRequestId: report.verificationRequestId,
      generatedAt: report.generatedAt,
      reviewStatus: report.reviewStatus,
      ...toReportView({
        details: report.verificationRequest.details,
        user: report.verificationRequest.user,
        tierCode: report.verificationTier?.code ?? null,
        checklistItems: report.checklistItems,
        additionalNotes: report.additionalNotes,
        reportUrl: report.reportUrl,
        reportDocument: report.media[0] ?? null,
      }),
    };
  } catch (error) {
    logger.error(`Error fetching agent report reportId=${reportId} agentId=${agentId} ${error}`);
    throw error;
  }
};
