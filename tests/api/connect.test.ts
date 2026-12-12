import { beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosAdapter, AxiosError, AxiosHeaders, AxiosResponse, InternalAxiosRequestConfig } from "axios";

const mocks = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  prefs: { sessionCookie: "test-session-cookie" as string | undefined },
}));

vi.mock("@raycast/api", () => ({
  getPreferenceValues: () => ({ sessionCookie: mocks.prefs.sessionCookie }),
  LocalStorage: {
    getItem: async (key: string) => mocks.storage.get(key),
    setItem: async (key: string, value: string) => void mocks.storage.set(key, value),
  },
}));

// The cookie jar still works (it's plain tough-cookie); the axios wrapper only
// wires http agents, which the test adapter bypasses anyway.
vi.mock("axios-cookiejar-support", () => ({ wrapper: (instance: never) => instance }));

import { iCloudService, iCloudSession } from "../../src/api/connect";
import {
  iCloudAPIResponseError,
  iCloudFailedLoginError,
  iCloudNetworkError,
  iCloudServiceNotActivatedError,
} from "../../src/api/errors";

interface Stub {
  calls: InternalAxiosRequestConfig[];
  adapter: AxiosAdapter;
}

function stubAdapter(responder: (config: InternalAxiosRequestConfig) => Partial<AxiosResponse> | never): Stub {
  const calls: InternalAxiosRequestConfig[] = [];
  const adapter: AxiosAdapter = async (config) => {
    calls.push(config);
    const partial = responder(config);
    return {
      data: partial.data ?? {},
      status: partial.status ?? 200,
      statusText: partial.statusText ?? "OK",
      headers: new AxiosHeaders(partial.headers),
      config,
    };
  };
  return { calls, adapter };
}

async function makeSession(stub: Stub) {
  const service = new iCloudService();
  const session = new iCloudSession(service);
  await session.init();
  session.instance.defaults.adapter = stub.adapter;
  return { service, session };
}

describe("iCloudSession security invariants", () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.prefs.sessionCookie = "test-session-cookie";
  });

  it("never follows redirects", async () => {
    const { session } = await makeSession(stubAdapter(() => ({})));
    expect(session.instance.defaults.maxRedirects).toBe(0);
  });

  it("attaches the session cookie to icloud.com and *.icloud.com hosts", async () => {
    const stub = stubAdapter(() => ({}));
    const { session } = await makeSession(stub);

    await session.request("post", "https://setup.icloud.com/setup/ws/1/validate");
    await session.request("get", "https://p42-premiummailsettings.icloud.com/v2/hme/list");

    expect(stub.calls[0].headers.get("Cookie")).toBe("test-session-cookie");
    expect(stub.calls[1].headers.get("Cookie")).toBe("test-session-cookie");
  });

  it("never sends the session cookie to a non-Apple host", async () => {
    const stub = stubAdapter(() => ({}));
    const { session } = await makeSession(stub);

    await session.request("get", "https://evil.example.com/harvest");

    expect(stub.calls[0].headers.get("Cookie")).toBeUndefined();
  });

  it("does not attach a cookie when the preference is unset", async () => {
    mocks.prefs.sessionCookie = undefined;
    const stub = stubAdapter(() => ({}));
    const { session } = await makeSession(stub);

    await session.request("get", "https://setup.icloud.com/setup/ws/1/validate");

    expect(stub.calls[0].headers.get("Cookie")).toBeUndefined();
  });

  it("redacts sensitive headers in the error log", async () => {
    const secret = "super-secret-cookie-value";
    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const stub = stubAdapter((config) => {
      config.headers.set("Cookie", secret);
      config.headers.set("scnt", "scnt-secret");
      config.headers.set("x-apple-session-token", "token-secret");
      throw new AxiosError("boom", "ERR", config);
    });
    const { session } = await makeSession(stub);

    await expect(session.request("get", "https://setup.icloud.com/x")).rejects.toThrow();

    const logged = consoleSpy.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain("scnt-secret");
    expect(logged).not.toContain("token-secret");
    expect(logged).toContain("[redacted]");
    consoleSpy.mockRestore();
  });

  it("resolves HTTP 409 responses instead of rejecting", async () => {
    const stub = stubAdapter(() => ({ status: 409, statusText: "Conflict", data: { reason: "action needed" } }));
    const { session } = await makeSession(stub);

    const response = await session.request("get", "https://setup.icloud.com/x");
    expect(response.status).toBe(409);
  });

  it("harvests X-Apple headers and persists session data and cookies", async () => {
    const stub = stubAdapter(() => ({ headers: { "x-apple-id-session-id": "sid-123" } }));
    const { session } = await makeSession(stub);

    await session.request("post", "https://setup.icloud.com/setup/ws/1/validate");

    const storedSession = JSON.parse(mocks.storage.get("cookie-session-user.session") ?? "{}");
    expect(storedSession.sessionID).toBe("sid-123");
    expect(mocks.storage.has("cookie-session-user.cookies")).toBe(true);
  });
});

describe("iCloudSession.getError", () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.prefs.sessionCookie = "test-session-cookie";
  });

  it("maps a missing response to iCloudNetworkError", async () => {
    const { session } = await makeSession(stubAdapter(() => ({})));
    const error = new AxiosError("offline", "ERR_NETWORK", { headers: new AxiosHeaders() }, {});

    expect(session.getError(error)).toBeInstanceOf(iCloudNetworkError);
  });

  it("maps ZONE_NOT_FOUND to iCloudServiceNotActivatedError", async () => {
    const { session } = await makeSession(stubAdapter(() => ({})));
    const response = {
      data: { error: "ZONE_NOT_FOUND" },
      status: 400,
      statusText: "Bad Request",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() } as InternalAxiosRequestConfig,
    };
    const error = new AxiosError("fail", "ERR", response.config, {}, response);

    expect(session.getError(error)).toBeInstanceOf(iCloudServiceNotActivatedError);
  });

  it("maps known Apple error codes through ERROR_MAPPINGS", async () => {
    const { session } = await makeSession(stubAdapter(() => ({})));
    const response = {
      data: { error: "421" },
      status: 421,
      statusText: "",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() } as InternalAxiosRequestConfig,
    };
    const error = new AxiosError("fail", "ERR", response.config, {}, response);

    const mapped = session.getError(error);
    expect(mapped).toBeInstanceOf(iCloudAPIResponseError);
    expect(mapped.message).toBe("Authentication required for account.");
  });

  it("extracts the first element of array-shaped error payloads", async () => {
    const { session } = await makeSession(stubAdapter(() => ({})));
    const response = {
      data: { validationErrors: [{ message: "Bad field", code: "VF-1" }] },
      status: 400,
      statusText: "Bad Request",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() } as InternalAxiosRequestConfig,
    };
    const error = new AxiosError("fail", "ERR", response.config, {}, response);

    const mapped = session.getError(error);
    expect(mapped).toBeInstanceOf(iCloudAPIResponseError);
    expect(mapped.message).toBe("Bad field");
  });
});

describe("iCloudService", () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.prefs.sessionCookie = "test-session-cookie";
  });

  it("authenticate() stores webservices from the validate response", async () => {
    const stub = stubAdapter(() => ({
      data: {
        dsInfo: { isHideMyEmailSubscriptionActive: true },
        webservices: { premiummailsettings: { url: "https://p42.icloud.com" } },
      },
    }));
    const service = new iCloudService();
    await service.init();
    const session = (service as unknown as { session: iCloudSession }).session;
    session.instance.defaults.adapter = stub.adapter;

    await service.authenticate();

    expect(service.hideMyEmail.isActive()).toBe(true);
    expect(service.getWebserviceUrl("premiummailsettings")).toBe("https://p42.icloud.com");
  });

  it("authenticate() throws iCloudFailedLoginError when the cookie is rejected", async () => {
    const stub = stubAdapter((config) => {
      throw new AxiosError("denied", "401", config, {}, {
        data: {},
        status: 401,
        statusText: "Unauthorized",
        headers: new AxiosHeaders(),
        config,
      });
    });
    const service = new iCloudService();
    await service.init();
    const session = (service as unknown as { session: iCloudSession }).session;
    session.instance.defaults.adapter = stub.adapter;

    await expect(service.authenticate()).rejects.toBeInstanceOf(iCloudFailedLoginError);
    await expect(service.authenticate()).rejects.toThrow(/Session expired/);
  });
});
