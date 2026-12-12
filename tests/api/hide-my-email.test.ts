import { beforeEach, describe, expect, it, vi } from "vitest";
import { HideMyEmailService } from "../../src/api/hide-my-email";
import { iCloudAPIResponseError } from "../../src/api/errors";
import type { iCloudService, iCloudSession } from "../../src/api/connect";

const ROOT = "https://p42-premiummailsettings.icloud.com";

const request = vi.fn();

function makeService(subscriptionActive = true) {
  const service = { dsInfo: { isHideMyEmailSubscriptionActive: subscriptionActive } } as unknown as iCloudService;
  const session = { request } as unknown as iCloudSession;
  return new HideMyEmailService(ROOT, service, session);
}

function ok(result: Record<string, unknown> = {}) {
  return { data: { success: true, result } };
}

describe("HideMyEmailService", () => {
  beforeEach(() => {
    request.mockReset();
  });

  it("isActive reflects the dsInfo subscription flag", () => {
    expect(makeService(true).isActive()).toBe(true);
    expect(makeService(false).isActive()).toBe(false);
  });

  it("lists addresses via GET v2/hme/list", async () => {
    request.mockResolvedValue(ok({ hmeEmails: [{ hme: "a@privaterelay.appleid.com" }] }));
    const result = await makeService().getAllAdresses();

    expect(request).toHaveBeenCalledWith("get", `${ROOT}/v2/hme/list`, {
      headers: { "Content-Type": "application/json" },
    }, false);
    expect(result).toEqual({ hmeEmails: [{ hme: "a@privaterelay.appleid.com" }] });
  });

  it("toggles an address via v1 deactivate/reactivate", async () => {
    request.mockResolvedValue(ok());
    const service = makeService();

    await service.toggleActive("anon-1", "deactivate");
    expect(request).toHaveBeenLastCalledWith("post", `${ROOT}/v1/hme/deactivate`, {
      headers: { "Content-Type": "application/json" },
      data: { anonymousId: "anon-1" },
    }, false);

    await service.toggleActive("anon-1", "reactivate");
    expect(request).toHaveBeenLastCalledWith("post", `${ROOT}/v1/hme/reactivate`, {
      headers: { "Content-Type": "application/json" },
      data: { anonymousId: "anon-1" },
    }, false);
  });

  it("updates metadata", async () => {
    request.mockResolvedValue(ok());
    await makeService().updateMetaData("anon-1", { label: "L", note: "N" });
    expect(request).toHaveBeenCalledWith("post", `${ROOT}/v1/hme/updateMetaData`, {
      headers: { "Content-Type": "application/json" },
      data: { anonymousId: "anon-1", label: "L", note: "N" },
    }, false);
  });

  it("deletes an address", async () => {
    request.mockResolvedValue(ok());
    await makeService().deleteAddress("anon-1");
    expect(request).toHaveBeenCalledWith("post", `${ROOT}/v1/hme/delete`, {
      headers: { "Content-Type": "application/json" },
      data: { anonymousId: "anon-1" },
    }, false);
  });

  it("generates an address and returns the hme field", async () => {
    request.mockResolvedValue(ok({ hme: "x@icloud.com" }));
    expect(await makeService().generateAddress()).toBe("x@icloud.com");
    expect(request).toHaveBeenCalledWith("post", `${ROOT}/v1/hme/generate`, {
      headers: { "Content-Type": "application/json" },
      data: {},
    }, false);
  });

  it("reserves a generated address with its metadata", async () => {
    request.mockResolvedValue(ok());
    await makeService().addAddress("x@icloud.com", { label: "L", note: "N" });
    expect(request).toHaveBeenCalledWith("post", `${ROOT}/v1/hme/reserve`, {
      headers: { "Content-Type": "application/json" },
      data: { hme: "x@icloud.com", label: "L", note: "N" },
    }, false);
  });

  it("throws iCloudAPIResponseError when the API reports failure", async () => {
    request.mockResolvedValue({ data: { success: false, error: { errorMessage: "Nope", errorCode: "-1" } } });
    await expect(makeService().deleteAddress("anon-1")).rejects.toBeInstanceOf(iCloudAPIResponseError);
    await expect(makeService().deleteAddress("anon-1")).rejects.toThrow("Nope");
  });
});
