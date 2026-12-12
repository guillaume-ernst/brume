import { beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosAdapter, AxiosError, AxiosHeaders, AxiosResponse, InternalAxiosRequestConfig } from "axios";

const mocks = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  prefs: { sessionCookie: "test-session-cookie" as string | undefined },
  extract: vi.fn(),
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

// Browser extraction shells out to sqlite3/security — always mocked in tests.
vi.mock("../../src/api/browser-cookies", () => ({ extractICloudCookies: mocks.extract }));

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
    mocks.extract.mockReset();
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

  it("authenticate() throws iCloudFailedLoginError when the cookie is rejected and no browser session exists", async () => {
    mocks.extract.mockResolvedValue(null);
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
  });

  it("refreshes a stale cookie from the browser and retries once", async () => {
    mocks.extract.mockResolvedValue({ header: "fresh=abc", source: "Firefox" });
    let attempt = 0;
    const stub = stubAdapter((config) => {
      attempt++;
      if (attempt === 1) {
        throw new AxiosError("denied", "401", config, {}, {
          data: {},
          status: 401,
          statusText: "Unauthorized",
          headers: new AxiosHeaders(),
          config,
        });
      }
      return { data: { dsInfo: {}, webservices: { premiummailsettings: { url: "https://p42.icloud.com" } } } };
    });
    const service = new iCloudService();
    await service.init();
    const session = (service as unknown as { session: iCloudSession }).session;
    session.instance.defaults.adapter = stub.adapter;

    await service.authenticate();

    expect(stub.calls).toHaveLength(2);
    expect(stub.calls[1].headers.get("Cookie")).toBe("fresh=abc");
    expect(mocks.storage.get("browserCookie")).toBe("fresh=abc");
    expect(service.getWebserviceUrl("premiummailsettings")).toBe("https://p42.icloud.com");
  });

  it("authenticate(password) runs the SRP-6a flow: authorize prefetch → init → complete → accountLogin", async () => {
    const service = new iCloudService("tester@icloud.com");
    await service.init();
    const session = (service as unknown as { session: iCloudSession }).session;

    const stub = stubAdapter((config) => {
      if (config.url?.includes("/signin/init")) {
        return {
          data: {
            salt: Buffer.from("0123456789abcdef").toString("base64"),
            b: Buffer.alloc(256, 7).toString("base64"),
            c: "challenge-1",
            iteration: 20000,
            protocol: "s2k_fo",
          },
        };
      }
      if (config.url?.includes("/signin/complete")) {
        return { headers: { "x-apple-session-token": "st-123" } };
      }
      if (config.url?.includes("/accountLogin")) {
        return { data: { dsInfo: { hsaVersion: 1 }, webservices: { premiummailsettings: { url: "u" } } } };
      }
      return {};
    });
    session.instance.defaults.adapter = stub.adapter;

    await service.authenticate("app-password");

    const urls = stub.calls.map((c) => c.url ?? "");
    expect(urls[0]).toContain("/authorize/signin");
    expect(stub.calls[0].params).toMatchObject({ authVersion: "latest", skVersion: "7" });
    expect(urls[1]).toContain("/signin/init");
    expect(JSON.parse(String(stub.calls[1].data))).toMatchObject({
      accountName: "tester@icloud.com",
      protocols: ["s2k", "s2k_fo"],
    });
    // Apple's bot shield requires a browser UA + FD client info on idmsa calls
    expect(stub.calls[1].headers.get("X-Apple-FD-Client-Info")).toContain("Safari");
    expect(stub.calls[1].headers.get("X-Apple-Frame-Id")).toBeTruthy();
    expect(stub.calls[1].headers.get("Referer")).toBe("https://idmsa.apple.com/appleauth/auth");
    expect(urls[2]).toContain("/signin/complete");
    const completeBody = JSON.parse(String(stub.calls[2].data));
    expect(completeBody.c).toBe("challenge-1");
    expect(completeBody.m1).toBeTruthy();
    expect(completeBody.m2).toBeTruthy();
    expect(completeBody.trustTokens).toEqual([]);
    expect(urls[3]).toContain("/accountLogin");
  });

  it("includes the stored trust token in the SRP complete payload", async () => {
    mocks.storage.set("tester@icloud.com.session", JSON.stringify({ trustToken: "tt-9" }));
    const service = new iCloudService("tester@icloud.com");
    await service.init();
    const session = (service as unknown as { session: iCloudSession }).session;

    const stub = stubAdapter((config) => {
      if (config.url?.includes("/signin/init")) {
        return {
          data: {
            salt: Buffer.from("0123456789abcdef").toString("base64"),
            b: Buffer.alloc(256, 7).toString("base64"),
            c: "c",
            iteration: 20000,
            protocol: "s2k",
          },
        };
      }
      if (config.url?.includes("/accountLogin")) return { data: { dsInfo: {}, webservices: {} } };
      return {};
    });
    session.instance.defaults.adapter = stub.adapter;

    await service.authenticate("pw");
    const completeBody = JSON.parse(String(stub.calls[2].data));
    expect(completeBody.trustTokens).toEqual(["tt-9"]);
  });

  it("authenticate() without credentials or cookie fails", async () => {
    mocks.prefs.sessionCookie = undefined;
    mocks.extract.mockResolvedValue(null);
    const service = new iCloudService();
    await service.init();
    const session = (service as unknown as { session: iCloudSession }).session;
    session.instance.defaults.adapter = stubAdapter(() => ({}));

    await expect(service.authenticate()).rejects.toThrow(/credentials/);
  });
});
