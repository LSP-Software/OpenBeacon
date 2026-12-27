import { checkServerCompatibility } from "@openbeacon/client-core/apiCompatibility.ts";
import { FEEDBACK_MESSAGE_MAX_LENGTH, submitFeedbackSchema } from "@openbeacon/schemas";
import { tryCatch } from "@openbeacon/shared";
import { useQuery } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { useState } from "react";
import { sendFeedback } from "../feedback.ts";
import { useViewer } from "../viewer.tsx";
import { Panel } from "./Panel.tsx";

const fieldClass =
  "mt-1.5 block w-full rounded-lg border border-tertiary-text bg-card px-3 py-2.5 placeholder:text-tertiary-text";

const statusText = {
  badEmail: "Enter a full email address, such as name@example.com.",
  error: "Could not send feedback. Please try again.",
  rateLimited:
    "Thanks for all your feedback! We’ve received a lot from you recently, so please wait a little while before sending more.",
  success: "Feedback sent to OpenBeacon. Thank you.",
};

export const FeedbackPanel = ({ side }: { side: "right" | "besideControls" }) => {
  const { config } = useViewer();
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<keyof typeof statusText | null>(null);
  const serverVersion = useQuery({
    queryKey: ["serverVersion"],
    queryFn: async () => (await checkServerCompatibility(config.server)).serverVersion,
  });

  const submit = async () => {
    const address = submitFeedbackSchema.shape.email.safeParse(email.trim() || undefined);
    if (!address.success) {
      setStatus("badEmail");
      return;
    }
    setSending(true);
    setStatus(null);
    const result = await tryCatch(
      sendFeedback({
        email: address.data,
        message,
        server: import.meta.env.DEV ? config.server : undefined,
        serverVersion: serverVersion.data ?? undefined,
      }),
    );
    setSending(false);
    if (result.error) {
      setStatus(
        result.error instanceof TRPCClientError && result.error.data?.code === "TOO_MANY_REQUESTS"
          ? "rateLimited"
          : "error",
      );
      return;
    }
    setMessage("");
    setEmail("");
    setStatus("success");
  };

  return (
    <Panel title="Send feedback" side={side} back={side === "right" ? "/settings" : undefined}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="px-4 pt-3 pb-4 wide:pt-0"
      >
        <p className="text-secondary-text">This goes to the OpenBeacon developers.</p>
        <label className="mt-4 block">
          <span className="font-semibold">Message</span>
          <textarea
            required
            maxLength={FEEDBACK_MESSAGE_MAX_LENGTH}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            className={`${fieldClass} h-36 resize-none`}
          />
        </label>
        <p className="mt-1 text-right text-sm text-tertiary-text">
          {message.length}/{FEEDBACK_MESSAGE_MAX_LENGTH}
        </p>
        <label className="mt-2 block">
          <span className="font-semibold">Email</span>{" "}
          <span className="text-tertiary-text">(optional, if you’d like a reply)</span>
          <input
            type="email"
            autoComplete="email"
            placeholder="name@example.com"
            aria-invalid={status === "badEmail"}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={fieldClass}
          />
        </label>
        <p role="status" className={status ? "mt-3" : ""}>
          {status ? statusText[status] : null}
        </p>
        <button
          type="submit"
          disabled={sending || message.trim() === ""}
          className="mt-4 h-10 w-full rounded-lg bg-action font-semibold text-white disabled:opacity-60"
        >
          {sending ? "Sending…" : "Send feedback"}
        </button>
      </form>
    </Panel>
  );
};
