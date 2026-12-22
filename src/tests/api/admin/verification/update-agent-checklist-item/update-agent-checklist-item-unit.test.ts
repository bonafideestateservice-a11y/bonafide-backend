import { NextFunction, Request, Response } from "express";
import { updateAgentAssignmentChecklistItem } from "../../../../../api/admin/verification/handlers/update-agent-checklist-item";
import { getVerificationAgentByUserId } from "../../../../../api/admin/authentication/services/database/agent";
import { updateAgentChecklistItem } from "../../../../../api/admin/verification/services/database/agent-assignment";
import { HttpStatusCode } from "../../../../../exceptions";

jest.mock("cloudinary", () => ({
  v2: {
    config: jest.fn(),
    uploader: { upload: jest.fn().mockResolvedValue({ secure_url: "https://cdn.test/photo.jpg" }) },
  },
}));
jest.mock("../../../../../api/admin/authentication/services/database/agent");
jest.mock("../../../../../api/admin/verification/services/database/agent-assignment");
jest.mock("../../../../../utils/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const mockedGetAgent = getVerificationAgentByUserId as jest.Mock;
const mockedUpdateItem = updateAgentChecklistItem as jest.Mock;

function buildMockReqRes(body: Record<string, unknown> = {}, files?: Express.Multer.File[]) {
  const req = {
    user: { id: "user-1" },
    params: { id: "assignment-1", itemId: "item-1" },
    body,
    files,
  } as unknown as Request;
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as unknown as Response;
  const next = jest.fn() as NextFunction;

  return { req, res, next };
}

describe("updateAgentAssignmentChecklistItem (unit)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetAgent.mockResolvedValue({ id: "agent-1" });
  });

  it("parses and persists a flat JSON result", async () => {
    mockedUpdateItem.mockResolvedValue({ id: "item-1" });
    const { req, res, next } = buildMockReqRes({ result: '{"outcome":"Clear"}' });

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(mockedUpdateItem).toHaveBeenCalledWith(
      "agent-1",
      "assignment-1",
      "item-1",
      undefined,
      [],
      { outcome: "Clear" },
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects malformed or nested report results", async () => {
    const { req, res, next } = buildMockReqRes({ result: '{"outcome":{"value":"Clear"}}' });

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: HttpStatusCode.BAD_REQUEST }),
    );
    expect(mockedUpdateItem).not.toHaveBeenCalled();
  });

  it("updates a checklist item without media", async () => {
    const item = { id: "item-1", label: "Front view", status: "COMPLETE", media: [] };

    mockedUpdateItem.mockResolvedValue(item);
    const { req, res, next } = buildMockReqRes({ status: "COMPLETE" });

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(mockedUpdateItem).toHaveBeenCalledWith(
      "agent-1",
      "assignment-1",
      "item-1",
      "COMPLETE",
      [],
      undefined,
    );
    expect(res.status).toHaveBeenCalledWith(HttpStatusCode.OK);
    expect(res.json).toHaveBeenCalledWith(item);
    expect(next).not.toHaveBeenCalled();
  });

  it.each([
    ["COMPLETED", "COMPLETE"],
    ["complete", "COMPLETE"],
    [" Pending ", "PENDING"],
  ])("accepts status %p as %s", async (sent, saved) => {
    mockedUpdateItem.mockResolvedValue({ id: "item-1" });
    const { req, res, next } = buildMockReqRes({ status: sent });

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(mockedUpdateItem).toHaveBeenCalledWith(
      "agent-1",
      "assignment-1",
      "item-1",
      saved,
      [],
      undefined,
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("keeps the current status when none is sent (adding photos only)", async () => {
    mockedUpdateItem.mockResolvedValue({ id: "item-1" });
    const { req, res, next } = buildMockReqRes({});

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(mockedUpdateItem).toHaveBeenCalledWith(
      "agent-1",
      "assignment-1",
      "item-1",
      undefined,
      [],
      undefined,
    );
  });

  it("rejects an invalid status", async () => {
    const { req, res, next } = buildMockReqRes({ status: "DONE" });

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: HttpStatusCode.BAD_REQUEST }),
    );
    expect(mockedUpdateItem).not.toHaveBeenCalled();
  });

  it("returns 404 when the checklist item is not owned by the agent", async () => {
    mockedUpdateItem.mockResolvedValue(null);
    const { req, res, next } = buildMockReqRes({ status: "COMPLETE" });

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: HttpStatusCode.NOT_FOUND }),
    );
    expect(res.status).not.toHaveBeenCalled();
  });

  it("returns a conflict when the linked site visit cannot be completed", async () => {
    mockedUpdateItem.mockResolvedValue({ kind: "INVALID_SITE_VISIT_TRANSITION" });
    const { req, res, next } = buildMockReqRes({ status: "COMPLETE" });

    await updateAgentAssignmentChecklistItem(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: HttpStatusCode.CONFLICT }),
    );
    expect(res.status).not.toHaveBeenCalled();
  });
});
