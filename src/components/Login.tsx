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
import { iCloudService } from "../api/connect";

export function Login({ onLogin }: { onLogin: (service: iCloudService) => void }) {
  const prefs = getPreferenceValues<{ sessionCookie?: string }>();
  const [failed, setFailed] = useState(false);
  const effectRan = useRef(false);

  useEffect(() => {
    // For React Strict Mode, which mounts twice
    if (!prefs.sessionCookie || effectRan.current) return;
    effectRan.current = true;
    (async () => {
      const iService = new iCloudService();
      await iService.init();

      const toast = await showToast({ style: Toast.Style.Animated, title: "Authenticating via cookie..." });
      try {
        await iService.authenticate();

        if (!iService.hideMyEmail.isActive()) {
          toast.style = Toast.Style.Failure;
          toast.title = "Unable to access service";
          toast.message = "Are you sure the Hide My Email feature is activated?";
          setFailed(true);
          return;
        }

        onLogin(iService);
        toast.style = Toast.Style.Success;
        toast.title = "Logged in";
      } catch (error) {
        toast.style = Toast.Style.Failure;
        toast.title = "Session Failed";
        toast.message = (error as { message: string }).message;
        setFailed(true);
      }
    })();
  }, []);

  if (!prefs.sessionCookie || failed) {
    return (
      <Form
        actions={
          <ActionPanel>
            <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            {/* eslint-disable-next-line @raycast/prefer-title-case -- Apple's "iCloud" branding is intentionally not Title Case */}
            <Action.OpenInBrowser title="Open iCloud.com" url="https://icloud.com" />
          </ActionPanel>
        }
      >
        <Form.Description
          title="iCloud Session Cookie required"
          text="Brume signs in with a session cookie copied from an authenticated icloud.com browser session (see the README for step-by-step instructions). Paste it into the extension preferences."
        />
      </Form>
    );
  }

  return <Form isLoading />;
}
