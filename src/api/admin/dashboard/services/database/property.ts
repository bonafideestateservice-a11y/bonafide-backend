import { Prisma, Property, PropertyStatus, PropertyType } from "@prisma/client";
import { prismaClient } from "../../../../../utils/prisma";
import { logger } from "../../../../../utils/logger";

export type PropertyListStatus = "all" | "published" | "unpublished";
export type PropertySortBy = "createdAt" | "price";
export type PropertySortOrder = "asc" | "desc";

export type CreatePropertyData = Prisma.PropertyCreateInput;
export type UpdatePropertyData = Prisma.PropertyUpdateInput;

export interface GetPropertiesQuery {
  status?: PropertyListStatus;
  search?: string;
  type?: PropertyType;
  page?: number;
  limit?: number;
  sortBy?: PropertySortBy;
  sortOrder?: PropertySortOrder;
  /** Whole naira, inclusive. */
  minPrice?: number;
  maxPrice?: number;
  area?: string;
  city?: string;
}

export const propertySelect = {
  id: true,
  number: true,
  name: true,
  propertyType: true,
  area: true,
  city: true,
  country: true,
  address: true,
  priceAmount: true,
  priceCurrency: true,
  viewCount: true,
  coverImageUrl: true,
  isPublished: true,
  description: true,
  bedrooms: true,
  bathrooms: true,
  sizeSqm: true,
  yearBuilt: true,
  amenities: true,
  imageUrls: true,
  createdAt: true,
} satisfies Prisma.PropertySelect;

export type PropertyListItem = Prisma.PropertyGetPayload<{ select: typeof propertySelect }>;

const propertyListSelect = {
  ...propertySelect,
  agent: { select: { id: true, name: true } },
} satisfies Prisma.PropertySelect;

const escapeRegularExpression = (value: string): string =>
  value.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

export interface PropertyListResult {
  data: Prisma.PropertyGetPayload<{ select: typeof propertyListSelect }>[];
  meta: { page: number; limit: number; totalItems: number; totalPages: number };
  counts: { all: number; published: number; unpublished: number };
}

export const createProperty = async (data: CreatePropertyData): Promise<Property> => {
  try {
    const property = await prismaClient.property.create({ data });

    logger.info(`Property created propertyId=${property.id}`);

    return property;
  } catch (error) {
    logger.error(`Error creating property ${error}`);
    throw error;
  }
};

export const getAllProperties = async ({
  status = "all",
  search = "",
  type,
  page = 1,
  limit = 12,
  sortBy = "createdAt",
  sortOrder = "desc",
  minPrice,
  maxPrice,
  area,
  city,
}: GetPropertiesQuery = {}): Promise<PropertyListResult> => {
  const normalizedSearch = search.trim();
  const statusWhere: Prisma.PropertyWhereInput =
    status === "published"
      ? { isPublished: true }
      : status === "unpublished"
        ? { isPublished: false }
        : {};

  try {
    const matchingSearchIds = normalizedSearch
      ? await prismaClient.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT "id"
          FROM "Property"
          WHERE LOWER(COALESCE("name", '')) ~ ${`(^|[^[:alnum:]])${escapeRegularExpression(normalizedSearch.toLowerCase())}([^[:alnum:]]|$)`}
             OR LOWER(COALESCE("address", '')) ~ ${`(^|[^[:alnum:]])${escapeRegularExpression(normalizedSearch.toLowerCase())}([^[:alnum:]]|$)`}
             OR LOWER(COALESCE("area", '')) ~ ${`(^|[^[:alnum:]])${escapeRegularExpression(normalizedSearch.toLowerCase())}([^[:alnum:]]|$)`}
             OR LOWER(COALESCE("city", '')) ~ ${`(^|[^[:alnum:]])${escapeRegularExpression(normalizedSearch.toLowerCase())}([^[:alnum:]]|$)`}
        `)
      : undefined;
    const baseWhere: Prisma.PropertyWhereInput = {
      deletedAt: null,
      ...(type ? { propertyType: type } : {}),
      ...(minPrice !== undefined || maxPrice !== undefined
        ? {
            priceAmount: {
              ...(minPrice !== undefined ? { gte: BigInt(minPrice) } : {}),
              ...(maxPrice !== undefined ? { lte: BigInt(maxPrice) } : {}),
            },
          }
        : {}),
      ...(area ? { area: { equals: area, mode: "insensitive" as const } } : {}),
      ...(city ? { city: { equals: city, mode: "insensitive" as const } } : {}),
      ...(matchingSearchIds ? { id: { in: matchingSearchIds.map(({ id }) => id) } } : {}),
    };
    const where: Prisma.PropertyWhereInput = { AND: [baseWhere, statusWhere] };
    const countWhere = (isPublished?: boolean): Prisma.PropertyWhereInput => ({
      AND: [baseWhere, ...(isPublished === undefined ? [] : [{ isPublished }])],
    });

    const [totalItems, data, all, published, unpublished] = await Promise.all([
      prismaClient.property.count({ where }),
      prismaClient.property.findMany({
        where,
        orderBy: { [sortBy === "price" ? "priceAmount" : "createdAt"]: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
        select: propertyListSelect,
      }),
      prismaClient.property.count({ where: countWhere() }),
      prismaClient.property.count({ where: countWhere(true) }),
      prismaClient.property.count({ where: countWhere(false) }),
    ]);

    logger.info(`Fetched properties count=${data.length} total=${totalItems}`);

    return {
      data,
      meta: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) },
      counts: { all, published, unpublished },
    };
  } catch (error) {
    logger.error(`Error fetching properties ${error}`);
    throw error;
  }
};

export const findProperty = async (id: string): Promise<Property | null> => {
  try {
    return await prismaClient.property.findFirst({ where: { id, deletedAt: null } });
  } catch (error) {
    logger.error(`Error finding property propertyId=${id} ${error}`);
    throw error;
  }
};

/** A property that isn't deleted, with its agent and inquiry and favorite counts. */
export const getPropertyDetail = async (id: string) => {
  try {
    return await prismaClient.property.findFirst({
      where: { id, deletedAt: null },
      include: {
        agent: { select: { id: true, name: true } },
        _count: { select: { inquiries: true, favorites: true } },
      },
    });
  } catch (error) {
    logger.error(`Error getting property propertyId=${id} ${error}`);
    throw error;
  }
};

// The updates below throw P2025 when the property doesn't exist or is deleted.

export const publishProperty = async (id: string, isPublished: boolean): Promise<Property> => {
  try {
    const property = await prismaClient.property.update({
      where: { id, deletedAt: null },
      data: { isPublished },
    });

    logger.info(`Property publication updated propertyId=${id} isPublished=${isPublished}`);

    return property;
  } catch (error) {
    logger.error(`Error updating property publication propertyId=${id} ${error}`);
    throw error;
  }
};

export const updateProperty = async (id: string, data: UpdatePropertyData): Promise<Property> => {
  try {
    const property = await prismaClient.property.update({ where: { id, deletedAt: null }, data });

    logger.info(`Property updated propertyId=${property.id}`);

    return property;
  } catch (error) {
    logger.error(`Error updating property propertyId=${id} ${error}`);
    throw error;
  }
};

/** Soft delete: the row is kept but hidden everywhere. */
export const deleteProperty = async (id: string): Promise<Property> => {
  try {
    const property = await prismaClient.property.update({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date() },
    });

    logger.info(`Property deleted propertyId=${property.id}`);

    return property;
  } catch (error) {
    logger.error(`Error deleting property propertyId=${id} ${error}`);
    throw error;
  }
};

/** Sets or clears (null) the property's agent; throws P2025 when it doesn't exist or is deleted. */
export const setPropertyAgent = async (id: string, agentId: string | null) => {
  try {
    const property = await prismaClient.property.update({
      where: { id, deletedAt: null },
      data: { agent: agentId ? { connect: { id: agentId } } : { disconnect: true } },
      select: { id: true, updatedAt: true, agent: { select: { id: true, name: true } } },
    });

    logger.info(`Property agent updated propertyId=${id} agentId=${agentId}`);

    return property;
  } catch (error) {
    logger.error(`Error updating property agent propertyId=${id} ${error}`);
    throw error;
  }
};

/** An agent can have at most this many properties assigned. */
export const MAX_AGENT_PROPERTIES = 5;

/** Properties (not deleted) assigned to the agent, other than `exceptPropertyId`. */
export const countAgentProperties = (agentId: string, exceptPropertyId: string) =>
  prismaClient.property.count({
    where: { agentId, deletedAt: null, id: { not: exceptPropertyId } },
  });

export const findAgentStatus = (id: string) =>
  prismaClient.verificationAgent.findUnique({ where: { id }, select: { status: true } });

export const countPropertiesByStatus = async (status: PropertyStatus): Promise<number> => {
  try {
    return await prismaClient.property.count({ where: { status, deletedAt: null } });
  } catch (error) {
    logger.error(`Error counting properties status=${status} ${error}`);
    throw error;
  }
};

export type PropertyWhereInput = Prisma.PropertyWhereInput;
