import request from "supertest";
import app from "../../../app";
import { prismaClient } from "../../../utils/prisma";

jest.mock("../../../utils/prisma", () => ({
  prismaClient: { $queryRaw: jest.fn() },
}));

const queryRaw = jest.mocked(prismaClient.$queryRaw);

describe("GET /api/healthcheck", () => {
  beforeEach(() => jest.clearAllMocks());

  it("reports healthy when the database query succeeds", async () => {
    queryRaw.mockResolvedValue([]);

    const response = await request(app).get("/api/healthcheck");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      data: { uptime: expect.any(Number), database: "connected" },
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it("reports unavailable when the database query fails", async () => {
    queryRaw.mockRejectedValue(new Error("database unavailable"));

    const response = await request(app).get("/api/healthcheck");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "error",
      data: { uptime: expect.any(Number), database: "unavailable" },
    });
  });
});
