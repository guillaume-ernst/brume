import { ActionPanel, Action, Form } from "@raycast/api";
import { useForm } from "@raycast/utils";

interface Credentials {
  appleID: string;
  password: string;
}

export function LoginForm({
  submit,
  defaultAppleID,
}: {
  submit: (credentials: Credentials) => Promise<void> | void;
  defaultAppleID?: string;
}) {
  const { handleSubmit, itemProps } = useForm<Credentials>({
    initialValues: {
      appleID: defaultAppleID ?? "",
    },
    onSubmit(values) {
      submit(values);
    },
    validation: {
      appleID: (value) => {
        if (!value?.trim()) {
          return "Email cannot be empty";
        }
      },
      password: (value) => {
        if (!value?.trim()) {
          return "Password cannot be empty";
        }
      },
    },
  });
  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Sign in" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description
        title=""
        text="Enter your Apple ID and an app-specific password (account.apple.com) or your account password. Your password is not stored."
      />
      {}
      <Form.TextField title="Apple ID" {...itemProps.appleID} />
      <Form.PasswordField title="Password" {...itemProps.password} />
    </Form>
  );
}
