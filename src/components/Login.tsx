import { useEffect, useState, useRef } from "react";
import {
  Action,
  ActionPanel,
  Form,
  Icon,
  getPreferenceValues,
  openExtensionPreferences,
  showToast,
  Toast,
} from "@raycast/api";
import { BROWSER_COOKIE_KEY, iCloudService } from "../api/connect";
import { extractICloudCookies } from "../api/browser-cookies";
import { LocalStorage } from "@raycast/api";
import { LoginForm } from "./forms/LoginForm";
import TwoFactorAuthForm from "./forms/TwoFactorAuthForm";

type View = "loading" | "login" | "twoFactor" | "setup";

interface Preferences {
  sessionCookie?: string;
  appleID?: string;
  applePassword?: string;
}

export function Login({ onLogin }: { onLogin: (service: iCloudService) => void }) {
  const prefs = getPreferenceValues<Preferences>();
  const [view, setView] = useState<View>("loading");
  const [service, setService] = useState<iCloudService | null>(null);
  const effectRan = useRef(false);

  async function finishAuth(iService: iCloudService, toast: Toast) {
    if (iService.requires2FA) {
      const lastTwoDigits = await iService.sendVerificationCode();
      toast.style = Toast.Style.Success;
      toast.title = lastTwoDigits
        ? `2FA code sent via SMS (••${lastTwoDigits})`
        : "2FA code sent to your trusted device";
      setService(iService);
      setView("twoFactor");
      return;
    }

    if (!iService.hideMyEmail.isActive()) {
      toast.style = Toast.Style.Failure;
      toast.title = "Unable to access service";
      toast.message = "Are you sure the Hide My Email feature is activated?";
      setView("setup");
      return;
    }

    toast.style = Toast.Style.Success;
    toast.title = "Logged in";
    onLogin(iService);
  }

  async function attemptAuth(iService: iCloudService, password: string | null) {
    const toast = await showToast({ style: Toast.Style.Animated, title: "Authenticating..." });
    try {
      await iService.authenticate(password);
      await finishAuth(iService, toast);
    } catch (error) {
      toast.style = Toast.Style.Failure;
      toast.title = "Login Failed";
      toast.message = (error as { message: string }).message;
      throw error;
    }
  }

  async function attemptCookieAuth() {
    const iService = new iCloudService();
    await iService.init();
    try {
      await attemptAuth(iService, null);
    } catch {
      setView("setup");
    }
  }

  async function importBrowserCookie() {
    const toast = await showToast({ style: Toast.Style.Animated, title: "Reading browser cookies..." });
    const extracted = await extractICloudCookies().catch(() => null);
    if (!extracted) {
      toast.style = Toast.Style.Failure;
      toast.title = "No iCloud session found";
      toast.message = "Sign in to icloud.com in your browser first";
      return;
    }
    await LocalStorage.setItem(BROWSER_COOKIE_KEY, extracted.header);
    toast.title = `Session imported from ${extracted.source}`;
    await attemptCookieAuth();
  }

  useEffect(() => {
    // For React Strict Mode, which mounts twice
    if (effectRan.current) return;
    effectRan.current = true;
    (async () => {
      if (prefs.appleID) {
        const iService = new iCloudService(prefs.appleID);
        await iService.init();
        try {
          await attemptAuth(iService, prefs.applePassword || null);
        } catch {
          // A stored password that failed is a preferences problem; a missing one can be typed in
          setView(prefs.applePassword ? "setup" : "login");
        }
      } else {
        await attemptCookieAuth();
      }
    })();
  }, []);

  if (view === "login") {
    return (
      <LoginForm
        defaultAppleID={prefs.appleID}
        submit={async ({ appleID, password }) => {
          const iService = new iCloudService(appleID);
          await iService.init();
          await attemptAuth(iService, password);
        }}
      />
    );
  }

  if (view === "twoFactor" && service) {
    return (
      <TwoFactorAuthForm
        submit={async (code: string) => {
          const toast = await showToast({ style: Toast.Style.Animated, title: "Validating code..." });
          try {
            await service.validate2FACode(code);
            await service.authenticate();
            await finishAuth(service, toast);
          } catch (error) {
            toast.style = Toast.Style.Failure;
            toast.title = "Invalid code";
            toast.message = (error as { message: string }).message;
          }
        }}
        resendCode={async () => {
          await service.sendVerificationCode();
          await showToast({ style: Toast.Style.Success, title: "Code sent" });
        }}
      />
    );
  }

  if (view === "setup") {
    return (
      <Form
        actions={
          <ActionPanel>
            <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            <Action
              title="Import Session from Browser"
              icon={Icon.Download}
              onAction={importBrowserCookie}
              shortcut={{ modifiers: ["cmd"], key: "i" }}
            />
            {/* eslint-disable-next-line @raycast/prefer-title-case -- Apple's "iCloud" branding is intentionally not Title Case */}
            <Action.OpenInBrowser title="Open iCloud.com" url="https://icloud.com" />
          </ActionPanel>
        }
      >
        <Form.Description
          title="Sign in to iCloud"
          text={
            "Two ways to authenticate:\n\n" +
            "1. Recommended — set your Apple ID and an app-specific password (account.apple.com) in the extension preferences. Sign-in then happens automatically.\n\n" +
            "2. Alternative — sign in to icloud.com in your browser, then use 'Import Session from Browser' (Cmd+I) or paste the session cookie into the preferences."
          }
        />
      </Form>
    );
  }

  return <Form isLoading />;
}
