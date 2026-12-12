import axios, { AxiosError, AxiosInstance, AxiosRequestConfig, AxiosResponse } from "axios";

import { CookieJar } from "tough-cookie";
import { wrapper } from "axios-cookiejar-support";
import { HideMyEmailService } from "./hide-my-email";

import {
  ERROR_MAPPINGS,
  iCloudAPIResponseError,
  iCloudFailedLoginError,
  iCloudNetworkError,
  iCloudServiceNotActivatedError,
} from "./errors";
import { LocalStorage, getPreferenceValues } from "@raycast/api";
import { getNestedHeader } from "./utils";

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
    scnt: "scnt",
  };

  private service: iCloudService;
  private jar!: CookieJar;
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

    // COOKIE BYPASS: Inject session cookie from preferences, scoped to iCloud hosts only
    if (prefs.sessionCookie) {
      const sessionCookie = prefs.sessionCookie;
      this.instance.interceptors.request.use((config) => {
        const host = new URL(config.url ?? "", iCloudService.HOME_ENDPOINT).hostname;
        if (host === "icloud.com" || host.endsWith(".icloud.com")) {
          config.headers.set("Cookie", sessionCookie);
        }
        return config;
      });
      this.instance.defaults.headers.common["Origin"] = "https://www.icloud.com";
      this.instance.defaults.headers.common["Referer"] = "https://www.icloud.com/";
    }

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
  static HOME_ENDPOINT: string = "https://www.icloud.com";
  static SETUP_ENDPOINT: string = "https://setup.icloud.com/setup/ws/1";

  private appleID: string;
  private session: iCloudSession;

  private webservices!: Record<string, unknown>;
  private sessionData: Record<string, unknown> = {};
  private data!: {
    dsInfo: Record<string, unknown>;
    webservices: Record<string, unknown>;
  };

  constructor(appleID: string = "cookie-session-user") {
    this.appleID = appleID;
    this.session = new iCloudSession(this);
  }

  async init() {
    const sessionData = await LocalStorage.getItem<string>(this.sessionKey);
    if (sessionData) {
      this.sessionData = JSON.parse(sessionData);
    }

    await this.session.init();
    Object.assign(this.session.instance.defaults.headers.common, {
      Origin: iCloudService.HOME_ENDPOINT,
      Referer: `${iCloudService.HOME_ENDPOINT}/`,
    });
  }

  async authenticate() {
    try {
      this.data = await this.validateToken();
      this.webservices = this.data?.webservices;
    } catch (error) {
      // Cookie expired or invalid
      throw new iCloudFailedLoginError("Session expired. Please update your Cookie in Preferences (Cmd+,).", {
        cause: error,
      });
    }
  }

  async validateToken() {
    const response = await this.session.request("post", `${iCloudService.SETUP_ENDPOINT}/validate`);
    return response.data;
  }

  updateSessionData(key: string, value: string) {
    this.sessionData[key] = value;
  }

  async storeSessionData() {
    await LocalStorage.setItem(this.sessionKey, JSON.stringify(this.sessionData));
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
