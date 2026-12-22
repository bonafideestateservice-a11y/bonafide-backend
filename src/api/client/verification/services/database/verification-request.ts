import { DocumentType, Prisma, VerificationRequest, VerificationStatus } from "@prisma/client";
import { appEvents, AppEventTypes } from "../../../../../events";
import { prismaClient } from "../../../../../utils/prisma";
import { logger } from "../../../../../utils/logger";

export interface CreateVerificationRequestData {
  userId: string;
  verificationTypeId: string;
  verificationPlanId?: string | null;
  verificationTierId?: string | null;
  monitoringPlanId?: string | null;
  recurringConsent?: boolean;
  recurringConsentAt?: Date | null;
  status?: VerificationStatus;
  details: Prisma.InputJsonValue;
  intendedUse?: string | null;
  additionalNote?: string | null;
}

export interface UpdateVerificationRequestData {
  userId?: string;
  verificationTypeId?: string;
  verificationPlanId?: string | null;
  verificationTierId?: string | null;
  monitoringPlanId?: string | null;
  recurringConsent?: boolean;
  recurringConsentAt?: Date | null;
  status?: VerificationStatus;
  details?: Prisma.InputJsonValue;
  additionalNote?: string | null;
  notifyOnInspectionStart?: boolean;
  notifyOnReportReady?: boolean;
}

export interface FindVerificationRequestUnique {
  id: string;
}

export type VerificationRequestSummary = Prisma.VerificationRequestGetPayload<{
  select: {
    id: true;
    details: true;
    status: true;
    updatedAt: true;
    verificationType: {
      select: {
        name: true;
        icon: true;
      };
    };
  };
}>;

export type VerificationRequestDetails = Prisma.VerificationRequestGetPayload<{
  select: {
    id: true;
    status: true;
    details: true;
    intendedUse: true;
    additionalNote: true;
    createdAt: true;
    verificationType: { select: { name: true } };
    verificationPlan: {
      select: {
        frequency: true;
        name: true;
        priceUsdCents: true;
        priceNgnKobo: true;
      };
    };
    verificationTier: {
      select: {
        id: true;
        code: true;
        name: true;
        description: true;
        priceUsdCents: true;
        quoteRequired: true;
      };
    };
    monitoringPlan: {
      select: {
        id: true;
        code: true;
        name: true;
        priceUsdCents: true;
        intervalCount: true;
        checksPerPeriod: true;
        reportsPerPeriod: true;
      };
    };
    recurringConsent: true;
  };
}>;

export const getVerificationRequestDetailsForUser = async (
  id: string,
  userId: string,
): Promise<VerificationRequestDetails | null> => {
  try {
    const verificationRequest = await prismaClient.verificationRequest.findFirst({
      where: { id, userId },
      select: {
        id: true,
        status: true,
        details: true,
        intendedUse: true,
        additionalNote: true,
        createdAt: true,
        verificationType: { select: { name: true } },
        verificationPlan: {
          select: {
            frequency: true,
            name: true,
            priceUsdCents: true,
            priceNgnKobo: true,
          },
        },
        verificationTier: {
          select: {
            id: true,
            code: true,
            name: true,
            description: true,
            priceUsdCents: true,
            quoteRequired: true,
          },
        },
        monitoringPlan: {
          select: {
            id: true,
            code: true,
            name: true,
            priceUsdCents: true,
            intervalCount: true,
            checksPerPeriod: true,
            reportsPerPeriod: true,
          },
        },
        recurringConsent: true,
      },
    });

    logger.info(
      `Verification request details lookup requestId=${id} userId=${userId} found=${!!verificationRequest}`,
    );

    return verificationRequest;
  } catch (error) {
    logger.error(`Error finding verification request details ${error}`);
    throw error;
  }
};

export const getVerificationRequestsForUser = async (
  userId: string,
  limit = 5,
): Promise<VerificationRequestSummary[]> => {
  try {
    const verificationRequests = await prismaClient.verificationRequest.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      take: limit,
      select: {
        id: true,
        details: true,
        status: true,
        updatedAt: true,
        verificationType: {
          select: {
            name: true,
            icon: true,
          },
        },
      },
    });

    logger.info(
      `Fetched verification requests for user userId=${userId} count=${verificationRequests.length}`,
    );

    return verificationRequests;
  } catch (error) {
    logger.error(`Error fetching verification requests for user ${error}`);
    throw error;
  }
};

export const createVerificationRequest = async (
  data: CreateVerificationRequestData,
): Promise<VerificationRequest> => {
  try {
    const verificationRequest = await prismaClient.verificationRequest.create({
      data,
    });

    appEvents.emit(AppEventTypes.VERIFICATION_REQUEST_CREATED, {
      verificationRequestId: verificationRequest.id,
      userId: verificationRequest.userId,
    });
    logger.info(`Verification request created successfully requestId=${verificationRequest.id}`);

    return verificationRequest;
  } catch (error) {
    logger.error(`Error creating verification request ${error}`);
    throw error;
  }
};

export const getAllVerificationRequests = async (): Promise<VerificationRequest[]> => {
  try {
    const verificationRequests = await prismaClient.verificationRequest.findMany({
      orderBy: { createdAt: "desc" },
    });

    logger.info(`Fetched all verification requests count=${verificationRequests.length}`);

    return verificationRequests;
  } catch (error) {
    logger.error(`Error fetching verification requests ${error}`);
    throw error;
  }
};

export const findVerificationRequest = async (
  unique: FindVerificationRequestUnique,
): Promise<VerificationRequest | null> => {
  try {
    const verificationRequest = await prismaClient.verificationRequest.findUnique({
      where: unique,
    });

    logger.info(
      `Verification request lookup requestId=${unique.id} found=${!!verificationRequest}`,
    );

    return verificationRequest;
  } catch (error) {
    logger.error(`Error finding verification request ${error} requestId=${unique.id}`);
    throw error;
  }
};

export const updateVerificationRequest = async (
  where: Prisma.VerificationRequestWhereUniqueInput,
  data: UpdateVerificationRequestData,
): Promise<VerificationRequest> => {
  try {
    const updated = await prismaClient.verificationRequest.update({
      where,
      data,
    });

    logger.info(`Verification request updated successfully requestId=${updated.id}`);

    return updated;
  } catch (error) {
    logger.error(`Error updating verification request ${error}`);
    throw new Error("Failed to update verification request");
  }
};

export const deleteVerificationRequest = async (
  where: Prisma.VerificationRequestWhereUniqueInput,
): Promise<VerificationRequest> => {
  try {
    const deleted = await prismaClient.verificationRequest.delete({ where });

    logger.info(`Verification request deleted successfully requestId=${deleted.id}`);

    return deleted;
  } catch (error) {
    logger.error(`Error deleting verification request ${error}`);
    throw new Error("Failed to delete verification request");
  }
};

export type VerificationRequestTracking = Prisma.VerificationRequestGetPayload<{
  select: {
    id: true;
    details: true;
    createdAt: true;
    notifyOnInspectionStart: true;
    notifyOnReportReady: true;
    verificationType: {
      select: {
        name: true;
      };
    };
    agentAssignment: {
      select: {
        status: true;
        transactionId: true;
        createdAt: true;
        scheduledAt: true;
        completedAt: true;
        progressPercent: true;
        checklistItems: {
          select: {
            status: true;
            media: {
              select: {
                url: true;
                fileName: true;
              };
            };
          };
        };
        agent: {
          select: {
            name: true;
            user: {
              select: {
                profilePhoto: true;
              };
            };
          };
        };
      };
    };
    reports: {
      select: { generatedAt: true; transactionId: true };
      orderBy: { generatedAt: "desc" };
      take: 1;
    };
    monitoringSubscriptions: {
      select: {
        status: true;
        interval: true;
        monitoringPlan: { select: { code: true } };
      };
      orderBy: { createdAt: "desc" };
      take: 1;
    };
    subscriptionPeriods: {
      select: {
        id: true;
        paidTransactionId: true;
        status: true;
        periodStart: true;
        periodEnd: true;
        requiredSiteVisits: true;
        completedSiteVisits: true;
        requiredReports: true;
        reportCount: true;
        siteVisits: {
          select: {
            id: true;
            visitNumber: true;
            status: true;
            completedAt: true;
          };
          orderBy: { visitNumber: "asc" };
        };
      };
      orderBy: { periodStart: "desc" };
      take: 1;
    };
  };
}>;

export const getVerificationRequestTrackingForUser = async (
  id: string,
  userId: string,
): Promise<VerificationRequestTracking | null> => {
  try {
    const tracking = await prismaClient.verificationRequest.findFirst({
      where: { id, userId },
      select: {
        id: true,
        details: true,
        createdAt: true,
        notifyOnInspectionStart: true,
        notifyOnReportReady: true,
        verificationType: {
          select: {
            name: true,
          },
        },
        agentAssignment: {
          select: {
            status: true,
            transactionId: true,
            createdAt: true,
            scheduledAt: true,
            completedAt: true,
            progressPercent: true,
            checklistItems: {
              select: {
                status: true,
                media: {
                  select: {
                    url: true,
                    fileName: true,
                  },
                },
              },
            },
            agent: {
              select: {
                name: true,
                user: {
                  select: {
                    profilePhoto: true,
                  },
                },
              },
            },
          },
        },
        reports: {
          select: { generatedAt: true, transactionId: true },
          orderBy: { generatedAt: "desc" },
          take: 1,
        },
        monitoringSubscriptions: {
          select: {
            status: true,
            interval: true,
            monitoringPlan: { select: { code: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        subscriptionPeriods: {
          select: {
            id: true,
            paidTransactionId: true,
            status: true,
            periodStart: true,
            periodEnd: true,
            requiredSiteVisits: true,
            completedSiteVisits: true,
            requiredReports: true,
            reportCount: true,
            siteVisits: {
              select: {
                id: true,
                visitNumber: true,
                status: true,
                completedAt: true,
              },
              orderBy: { visitNumber: "asc" },
            },
          },
          orderBy: { periodStart: "desc" },
          take: 1,
        },
      },
    });

    logger.info(
      `Verification request tracking lookup requestId=${id} userId=${userId} found=${!!tracking}`,
    );

    return tracking;
  } catch (error) {
    logger.error(`Error finding verification request tracking ${error}`);
    throw error;
  }
};

export type VerificationRequestReportSummary = Prisma.VerificationRequestGetPayload<{
  select: {
    details: true;
    reports: {
      select: {
        generatedAt: true;
        findings: true;
        tierNameSnapshot: true;
        packageScopeSnapshot: true;
        checklistItems: {
          select: {
            label: true;
            status: true;
            sortOrder: true;
            sectionKey: true;
            result: true;
            media: { select: { url: true; fileName: true }; take: 3 };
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
      };
      orderBy: { generatedAt: "desc" };
      take: 1;
    };
    agentAssignment: {
      select: {
        checklistItems: {
          select: {
            label: true;
            status: true;
            sortOrder: true;
            sectionKey: true;
            result: true;
            media: {
              select: {
                url: true;
                fileName: true;
              };
              take: 3;
            };
          };
        };
      };
    };
    verificationPlan: {
      select: {
        name: true;
      };
    };
  };
}>;

export const getVerificationRequestReportSummaryForUser = async (
  id: string,
  userId: string,
): Promise<VerificationRequestReportSummary | null> => {
  try {
    const summary = await prismaClient.verificationRequest.findFirst({
      where: {
        id,
        userId,
      },
      select: {
        details: true,
        reports: {
          select: {
            generatedAt: true,
            findings: true,
            tierNameSnapshot: true,
            packageScopeSnapshot: true,
            checklistItems: {
              select: {
                label: true,
                status: true,
                sortOrder: true,
                sectionKey: true,
                result: true,
                media: { select: { url: true, fileName: true }, take: 3 },
              },
              orderBy: { sortOrder: "asc" },
            },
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
        agentAssignment: {
          select: {
            checklistItems: {
              select: {
                label: true,
                status: true,
                sortOrder: true,
                sectionKey: true,
                result: true,
                media: {
                  select: {
                    url: true,
                    fileName: true,
                  },
                  take: 3,
                },
              },
            },
          },
        },
        verificationPlan: {
          select: {
            name: true,
          },
        },
      },
    });

    return summary;
  } catch (error) {
    logger.error(`Error getting verification request report summary ${error}`);
    throw error;
  }
};

export type VerificationRequestFullReport = Prisma.VerificationRequestGetPayload<{
  select: {
    id: true;
    userId: true;
    details: true;
    verificationTier: { select: { id: true; code: true; name: true } };
    user: { select: { fullName: true; phone: true; email: true } };
    reports: {
      select: {
        id: true;
        generatedAt: true;
        reviewStatus: true;
        summary: true;
        findings: true;
        tierNameSnapshot: true;
        packageScopeSnapshot: true;
        rating: true;
        clientComment: true;
        ratedAt: true;
        checklistItems: {
          select: {
            label: true;
            status: true;
            sortOrder: true;
            sectionKey: true;
            result: true;
            media: { select: { url: true; fileName: true } };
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
      };
      orderBy: { generatedAt: "desc" };
      take: 1;
    };
    agentAssignment: {
      select: {
        checklistItems: {
          select: {
            label: true;
            status: true;
            sortOrder: true;
            sectionKey: true;
            result: true;
            media: {
              select: {
                url: true;
                fileName: true;
              };
            };
          };
        };
      };
    };
  };
}>;

export const getVerificationRequestFullReportData = async (
  id: string,
): Promise<VerificationRequestFullReport | null> => {
  try {
    const fullReport = await prismaClient.verificationRequest.findFirst({
      where: {
        id,
      },
      select: {
        id: true,
        userId: true,
        details: true,
        verificationTier: { select: { id: true, code: true, name: true } },
        user: { select: { fullName: true, phone: true, email: true } },
        reports: {
          select: {
            id: true,
            generatedAt: true,
            reviewStatus: true,
            summary: true,
            findings: true,
            tierNameSnapshot: true,
            packageScopeSnapshot: true,
            rating: true,
            clientComment: true,
            ratedAt: true,
            checklistItems: {
              select: {
                label: true,
                status: true,
                sortOrder: true,
                sectionKey: true,
                result: true,
                media: { select: { url: true, fileName: true } },
              },
              orderBy: { sortOrder: "asc" },
            },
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
        agentAssignment: {
          select: {
            checklistItems: {
              select: {
                label: true,
                status: true,
                sortOrder: true,
                sectionKey: true,
                result: true,
                media: {
                  select: {
                    url: true,
                    fileName: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    return fullReport;
  } catch (error) {
    logger.error(`Error getting verification request full report ${error}`);
    throw error;
  }
};

/** The request's owner and its latest report: the one the full report shows. */
export const findLatestReport = (verificationRequestId: string) =>
  prismaClient.verificationRequest.findUnique({
    where: { id: verificationRequestId },
    select: {
      userId: true,
      reports: { select: { id: true }, orderBy: { generatedAt: "desc" }, take: 1 },
    },
  });

/** "Leave a Comment": saves (or overwrites) the client's rating and comment on a report. */
export const saveReportFeedback = (reportId: string, rating: number, comment: string | null) =>
  prismaClient.verificationReport.update({
    where: { id: reportId },
    data: { rating, clientComment: comment, ratedAt: new Date() },
    select: { id: true, rating: true, clientComment: true, ratedAt: true },
  });

export type VerificationRequestReportHistoryItem = Prisma.VerificationReportGetPayload<{
  select: {
    id: true;
    generatedAt: true;
    reviewStatus: true;
    viewedAt: true;
    findings: true;
    tierNameSnapshot: true;
    packageScopeSnapshot: true;
    transaction: { select: { paidAt: true; amountInCents: true; currency: true } };
    checklistItems: {
      select: {
        sortOrder: true;
        status: true;
        label: true;
        sectionKey: true;
        result: true;
        media: { select: { url: true; fileName: true } };
      };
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
  };
}>;

/** Every report for a client's request, newest first; null when the request isn't theirs. */
export const getVerificationRequestReportsForUser = async (
  id: string,
  userId: string,
): Promise<VerificationRequestReportHistoryItem[] | null> => {
  try {
    const verificationRequest = await prismaClient.verificationRequest.findFirst({
      where: { id, userId },
      select: {
        reports: {
          orderBy: [{ generatedAt: "desc" }, { createdAt: "desc" }],
          select: {
            id: true,
            generatedAt: true,
            reviewStatus: true,
            viewedAt: true,
            findings: true,
            tierNameSnapshot: true,
            packageScopeSnapshot: true,
            transaction: { select: { paidAt: true, amountInCents: true, currency: true } },
            checklistItems: {
              select: {
                sortOrder: true,
                status: true,
                label: true,
                sectionKey: true,
                result: true,
                media: { select: { url: true, fileName: true } },
              },
              orderBy: { sortOrder: "asc" },
            },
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
    });

    return verificationRequest?.reports ?? null;
  } catch (error) {
    logger.error(`Error getting verification request reports ${error}`);
    throw error;
  }
};
