import axios, {
  AxiosError,
  AxiosHeaders,
  AxiosInstance,
  AxiosRequestConfig,
  AxiosRequestHeaders,
  AxiosResponse,
} from "axios";
import { randomUUID } from "node:crypto";

import { SRP, SrpClient } from "fast-srp-hap";
import { CookieJar } from "tough-cookie";
import { wrapper } from "axios-cookiejar-support";
import { HideMyEmailService } from "./hide-my-email";

import {
  ERROR_MAPPINGS,
  iCloud2FAError,
  iCloudAPIResponseError,
  iCloudFailedLoginError,
  iCloudNetworkError,
  iCloudServiceNotActivatedError,
} from "./errors";
import { LocalStorage, getPreferenceValues } from "@raycast/api";
import { getNestedHeader, hashPassword, SrpProtocol } from "./utils";
import { extractICloudCookies } from "./browser-cookies";

export const BROWSER_COOKIE_KEY = "browserCookie";

interface ErrorData {
  error?: string;
  reason?: string;
  [key: string]: unknown;
}

export class iCloudSession {
  static HEADER_DATA: { [key: string]: string } = {
    "x-apple-id-account-country": "accountCountry",
    "x-apple-id-session-id": "sessionID",
    "x-apple-session-token": "sessionToken",
    "x-apple-twosv-trust-token": "trustToken",
    "x-apple-auth-attributes": "authAttributes",
    scnt: "scnt",
  };

  private service: iCloudService;
  private jar!: CookieJar;
  private injectedCookie: string | null = null;
  public instance!: AxiosInstance;

  constructor(service: iCloudService) {
    this.service = service;
  }

  async init() {
    const prefs = getPreferenceValues<{ sessionCookie?: string }>();

    const cookieJarData = await LocalStorage.getItem<string>(this.service.cookieJarKey);
    if (cookieJarData) {
      const parsedCookies = JSON.parse(cookieJarData);
      this.jar = CookieJar.deserializeSync(parsedCookies);
    } else {
      this.jar = new CookieJar();
    }

    this.instance = wrapper(
      axios.create({
        jar: this.jar,
        timeout: 5000,
        // Never follow redirects: the injected session cookie must never leak to another host
        maxRedirects: 0,
      }),
    );

    // Attach the injected cookie to iCloud hosts only — never to redirects or other domains
    this.instance.interceptors.request.use((config) => {
      if (!this.injectedCookie) return config;
      const host = new URL(config.url ?? "", iCloudService.HOME_ENDPOINT).hostname;
      if (host === "icloud.com" || host.endsWith(".icloud.com")) {
        config.headers.set("Cookie", this.injectedCookie);
      }
      return config;
    });

    const stored = await LocalStorage.getItem<string>(BROWSER_COOKIE_KEY);
    const cookie = prefs.sessionCookie || stored;
    if (cookie) this.setSessionCookie(cookie);

    // Handles 409 status code
    this.instance.interceptors.response.use(
      (response) => {
        return response;
      },
      (error) => {
        if (error.response && error.response.status === 409) {
          return Promise.resolve(error.response);
        }
        return Promise.reject(error);
      },
    );

    this.instance.interceptors.response.use(
      (response) => {
        return response;
      },
      (error) => {
        console.log("------- Error -------");
        console.log("------- Request -------");
        console.log("Request URL:", error.config.url);
        console.log("Request Headers:");
        for (const key in error.config.headers) {
          const sensitive = /^(cookie|set-cookie|scnt|x-apple-)/i.test(key);
          console.log(`${key}: ${sensitive ? "[redacted]" : error.config.headers[key]}`);
        }
        console.log("------- Response -------");
        const response = error?.response;
        if (response) {
          console.log("Status: ", response.status);
          console.log("StatusText: ", response.statusText);
          console.log("Data: ", response.data);
        } else if (error?.request) {
          console.log("error.request: ", error.request);
        } else {
          console.log("error.message: ", error.message);
        }
        console.log("------- ----- -------");

        return Promise.reject(error);
      },
    );
  }

  setSessionCookie(cookie: string) {
    this.injectedCookie = cookie;
    this.instance.defaults.headers.common["Origin"] = "https://www.icloud.com";
    this.instance.defaults.headers.common["Referer"] = "https://www.icloud.com/";
  }

  get hasInjectedCookie(): boolean {
    return this.injectedCookie !== null;
  }

  get headers() {
    return this.instance.defaults.headers;
  }

  get cookieJar(): CookieJar {
    return this.jar;
  }

  async request(
    method: string,
    url: string,
    options: AxiosRequestConfig = {},
    updateLocalStorage: boolean = true,
  ): Promise<AxiosResponse> {
    try {
      const response = await this.instance.request({ method, url, ...options });

      Object.entries(iCloudSession.HEADER_DATA).forEach(([header, value]) => {
        const headerValue = getNestedHeader(response.headers, header);
        if (headerValue) this.service.updateSessionData(value, headerValue);
      });

      if (updateLocalStorage) {
        // Saving session data
        await this.service.storeSessionData();

        // Saving cookies
        const cookies = this.jar.serializeSync();
        await LocalStorage.setItem(this.service.cookieJarKey, JSON.stringify(cookies));
      }

      return response;
    } catch (error) {
      if (axios.isAxiosError(error)) throw this.getError(error);

      console.log("An unexpected error occurred: ", error);
      throw error;
    }
  }

  getError(error: AxiosError) {
    const response = error?.response;
    if (!response && error?.request) {
      return new iCloudNetworkError("Network error: Please check your internet connection and try again.", {
        cause: error,
      });
    } else if (!response) {
      return new Error("An unexpected error occurred.", { cause: error });
    }

    let reason: string = error.message;
    let code: string = error.code || "";

    const errorData = response?.data as ErrorData;
    if (errorData) {
      reason = errorData?.reason || errorData?.error || response.statusText;
      code = errorData.error || String(response.status);

      for (const key in errorData) {
        if (Array.isArray(errorData[key]) && errorData[key]?.length > 0) {
          const errorList = errorData[key];
          reason = errorList[0]?.message;
          code = errorList[0]?.code;
        }
      }
    }

    if (["ZONE_NOT_FOUND", "AUTHENTICATION_FAILED"].includes(code)) {
      reason = "Please log into https://icloud.com/ to manually " + "finish setting up your iCloud service";
      return new iCloudServiceNotActivatedError(reason);
    }

    if (code in ERROR_MAPPINGS) {
      reason = ERROR_MAPPINGS[code];
    }

    return new iCloudAPIResponseError(reason);
  }
}

export class iCloudService {
  static AUTH_ENDPOINT: string = "https://idmsa.apple.com/appleauth/auth";
  static HOME_ENDPOINT: string = "https://www.icloud.com";
  static SETUP_ENDPOINT: string = "https://setup.icloud.com/setup/ws/1";
  static WIDGET_KEY: string = "d39ba9916b7251055b22c7f910e2ea796ee65e98b2ddecea8f5dde8d9d1a815d";
  // Apple's bot shield (appleauth_shld cookie) rejects non-browser user agents on idmsa endpoints
  static USER_AGENT: string =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3.1 Safari/605.1.15";

  private appleID: string;
  private clientID: string;
  private session: iCloudSession;

  private webservices!: Record<string, unknown>;
  private sessionData: Record<string, unknown> = {};
  private data!: {
    dsInfo: Record<string, unknown>;
    webservices: Record<string, unknown>;
    hsaChallengeRequired?: string;
    hsaTrustedBrowser?: string;
  };

  constructor(appleID: string = "cookie-session-user") {
    this.appleID = appleID;
    this.clientID = `auth-${randomUUID().toLowerCase()}`;
    this.session = new iCloudSession(this);
  }

  async init() {
    const sessionData = await LocalStorage.getItem<string>(this.sessionKey);
    if (sessionData) {
      this.sessionData = JSON.parse(sessionData);
    }

    if (this.sessionData?.clientID) {
      this.clientID = this.sessionData.clientID as string;
    } else {
      this.sessionData.clientID = this.clientID;
    }

    await this.session.init();
    Object.assign(this.session.instance.defaults.headers.common, {
      Origin: iCloudService.HOME_ENDPOINT,
      Referer: `${iCloudService.HOME_ENDPOINT}/`,
      "User-Agent": iCloudService.USER_AGENT,
    });
  }

  /**
   * Authentication chain, first success wins:
   * 1. Reuse the stored session token (previous SRP login)
   * 2. SRP-6a login with a password (app-specific passwords skip 2FA)
   * 3. Injected session cookie (preference, then browser-extracted)
   */
  async authenticate(password: string | null = null) {
    let loginSuccessful = false;

    if (this.sessionData?.sessionToken) {
      try {
        this.data = await this.validateToken();
        loginSuccessful = true;
      } catch (error) {
        if (error instanceof iCloudAPIResponseError) {
          console.log("Invalid authentication token, will log in from scratch.");
        } else {
          throw error;
        }
      }
    }

    if (!loginSuccessful && password) {
      await this.srpAuthenticate(password);
      await this.authenticateWithToken();
      loginSuccessful = true;
    }

    if (!loginSuccessful && this.session.hasInjectedCookie) {
      loginSuccessful = await this.authenticateWithCookie();
    }

    if (!loginSuccessful) {
      throw new iCloudFailedLoginError("Please provide credentials.");
    }

    this.webservices = this.data?.webservices;
  }

  private async authenticateWithCookie(): Promise<boolean> {
    try {
      this.data = await this.validateToken();
      return true;
    } catch {
      // The stored/explicit cookie is stale — try a fresh one from the local browser
      const extracted = await extractICloudCookies().catch(() => null);
      if (!extracted) return false;
      this.session.setSessionCookie(extracted.header);
      try {
        this.data = await this.validateToken();
      } catch {
        return false;
      }
      await LocalStorage.setItem(BROWSER_COOKIE_KEY, extracted.header);
      console.log(`Session refreshed from ${extracted.source} browser cookies.`);
      return true;
    }
  }

  async srpAuthenticate(password: string) {
    // Prime the OAuth flow — required by Apple since the SRP-6a migration (Oct 2024)
    await this.session.request("get", `${iCloudService.AUTH_ENDPOINT}/authorize/signin`, {
      params: {
        frame_id: this.clientID,
        skVersion: "7",
        iframeid: this.clientID,
        client_id: iCloudService.WIDGET_KEY,
        response_type: "code",
        redirect_uri: iCloudService.HOME_ENDPOINT,
        response_mode: "web_message",
        state: this.clientID,
        authVersion: "latest",
      },
    });

    // Ephemeral client key `a`; A = g^a mod N does not need the salt, so a probe
    // client can compute it before the init response arrives
    const a = await SRP.genKey(32);
    const probeClient = new SrpClient(SRP.params[2048], Buffer.alloc(1), Buffer.from(this.appleID), Buffer.alloc(1), a);
    const aPublic = probeClient.computeA().toString("base64");

    let c: string;
    let m1: Buffer;
    let m2: Buffer;
    try {
      const response = await this.session.request("post", `${iCloudService.AUTH_ENDPOINT}/signin/init`, {
        data: {
          a: aPublic,
          accountName: this.appleID,
          protocols: ["s2k", "s2k_fo"],
        },
        headers: this.getAuthHeaders(),
      });

      const salt = Buffer.from(response.data.salt, "base64");
      const iterations = response.data.iteration;
      const protocol = (response.data.protocol ?? "s2k") as SrpProtocol;
      c = response.data.c;
      const B = Buffer.from(response.data.b, "base64");

      const hashedPassword = hashPassword(password, salt, iterations, protocol);
      const srpClient = new SrpClient(SRP.params[2048], salt, Buffer.from(this.appleID), hashedPassword, a);

      srpClient.setB(B);
      m1 = srpClient.computeM1();
      m2 = srpClient.computeM2();
    } catch (error) {
      if (error instanceof iCloudAPIResponseError)
        throw new iCloudFailedLoginError(`SRP initiation failed.`, { cause: error });
      throw error;
    }

    if (m1 && m2 && c) {
      try {
        const trustTokens = this.sessionData?.trustToken ? [this.sessionData.trustToken] : [];
        // Sets session token
        await this.session.request("post", `${iCloudService.AUTH_ENDPOINT}/signin/complete`, {
          data: {
            accountName: this.appleID,
            c,
            m1: m1.toString("base64"),
            m2: m2.toString("base64"),
            rememberMe: true,
            trustTokens,
          },
          params: { isRememberMeEnabled: "true" },
          headers: this.getAuthHeaders(),
        });
      } catch (error) {
        if (error instanceof iCloudAPIResponseError) throw new iCloudFailedLoginError(error.message, { cause: error });
        throw error;
      }
    }
  }

  async authenticateWithToken() {
    const data: Record<string, unknown> = {
      accountCountryCode: this.sessionData.accountCountry || "",
      dsWebAuthToken: this.sessionData.sessionToken || "",
      extended_login: true,
      trustToken: this.sessionData.trustToken || "",
    };

    try {
      const response = await this.session.request("post", `${iCloudService.SETUP_ENDPOINT}/accountLogin`, { data });
      this.data = response.data;
    } catch (error) {
      if (error instanceof iCloudAPIResponseError)
        throw new iCloudFailedLoginError("Invalid authentication token.", { cause: error });
      throw error;
    }
  }

  async validateToken() {
    const response = await this.session.request("post", `${iCloudService.SETUP_ENDPOINT}/validate`);
    return response.data;
  }

  get requires2FA() {
    return (
      (this.data?.dsInfo?.hsaVersion ?? 0) == 2 &&
      ((this.data?.hsaChallengeRequired ?? false) || !this.isTrustedSession)
    );
  }

  get isTrustedSession() {
    return this.data?.hsaTrustedBrowser || false;
  }

  async validate2FACode(code: string) {
    const data = { securityCode: { code: code } };
    const headers = this.getAuthHeaders(true);

    await this.session.request("post", `${iCloudService.AUTH_ENDPOINT}/verify/trusteddevice/securitycode`, {
      data,
      headers,
    });
    const isTrusted = await this.trustSession();
    if (!isTrusted) {
      console.log("Failed to request trust. You will likely be prompted for the code again in the coming weeks");
    }
  }

  async sendVerificationCode() {
    const headers = this.getAuthHeaders(true);

    // ICDRSCapableDeviceCount, proxy for no linked devices, so send using trusted phone number
    if (!this.data?.dsInfo?.ICDRSCapableDeviceCount) {
      try {
        const data = { phoneNumber: { id: 1 }, mode: "sms" };
        const response = await this.session.request("put", `${iCloudService.AUTH_ENDPOINT}/verify/phone`, {
          data,
          headers,
        });
        return response.data?.phoneNumber?.lastTwoDigits;
      } catch (error) {
        if (error instanceof iCloudAPIResponseError) throw new iCloud2FAError(error.message, { cause: error });
        throw error;
      }
    }

    // There is a trusted device
    await this.session.request("put", `${iCloudService.AUTH_ENDPOINT}/verify/trusteddevice/securitycode`, { headers });
    return null;
  }

  async trustSession() {
    const headers = this.getAuthHeaders(true);

    try {
      await this.session.request("get", `${iCloudService.AUTH_ENDPOINT}/2sv/trust`, { headers });
      await this.authenticateWithToken();
      return true;
    } catch {
      console.log("Session trust failed.");
      return false;
    }
  }

  updateSessionData(key: string, value: string) {
    this.sessionData[key] = value;
  }

  async storeSessionData() {
    await LocalStorage.setItem(this.sessionKey, JSON.stringify(this.sessionData));
  }

  getAuthHeaders(addSessionData = false): AxiosRequestHeaders {
    const headers = new AxiosHeaders();
    headers.set("Accept", "application/json, text/javascript");
    headers.set("Content-Type", "application/json");
    headers.set("X-Apple-OAuth-Client-Id", iCloudService.WIDGET_KEY);
    headers.set("X-Apple-OAuth-Client-Type", "firstPartyAuth");
    headers.set("X-Apple-OAuth-Redirect-URI", "https://www.icloud.com");
    headers.set("X-Apple-OAuth-Require-Grant-Code", "true");
    headers.set("X-Apple-OAuth-Response-Mode", "web_message");
    headers.set("X-Apple-OAuth-Response-Type", "code");
    headers.set("X-Apple-OAuth-State", this.clientID);
    headers.set("X-Apple-Widget-Key", iCloudService.WIDGET_KEY);
    // Bot-shield fingerprint + frame id: required on idmsa auth calls (503 otherwise)
    headers.set("X-Apple-Frame-Id", this.clientID);
    headers.set(
      "X-Apple-FD-Client-Info",
      JSON.stringify({ U: iCloudService.USER_AGENT, L: "en-US", Z: "GMT+00:00", V: "1.1", F: "" }),
    );
    headers.set("Referer", iCloudService.AUTH_ENDPOINT);
    if (this.sessionData?.authAttributes) {
      headers.set("X-Apple-Auth-Attributes", this.sessionData.authAttributes as string);
    }

    if (addSessionData) {
      if (this.sessionData?.scnt) {
        headers.set("scnt", this.sessionData.scnt as string);
      }
      if (this.sessionData?.sessionID) {
        headers.set("X-Apple-ID-Session-Id", this.sessionData.sessionID as string);
      }
    }

    return headers;
  }

  getWebserviceUrl(wsKey: string): string {
    const hmeService = this.webservices?.[wsKey] as { url: string };
    return hmeService?.url ?? "";
  }

  get cookieJarKey() {
    return this.appleID + ".cookies";
  }

  get sessionKey() {
    return this.appleID + ".session";
  }

  get dsInfo() {
    return this.data?.dsInfo || undefined;
  }

  get hideMyEmail() {
    const serviceRoot = this.getWebserviceUrl("premiummailsettings");
    return new HideMyEmailService(serviceRoot, this, this.session);
  }
}
