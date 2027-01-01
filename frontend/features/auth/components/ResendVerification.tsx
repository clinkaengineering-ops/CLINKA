"use client";

import { useState } from "react";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import { authApi } from "../api/auth.api";

/** Asks for the verification mail again: someone whose mail was lost could never sign in. */
export function ResendVerification({ email }: { email: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const send = async () => {
    setState("sending");
    try {
      await authApi.resendVerification(email);
      setState("sent");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="space-y-2">
      {state === "sent" ? (
        <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{t("auth.resend.sent")}</p>
      ) : (
        <Button type="button" variant="secondary" className="w-full" onClick={send} disabled={state === "sending"}>
          {t(state === "sending" ? "auth.resend.sending" : "auth.resend")}
        </Button>
      )}
      {state === "failed" && <p role="alert" className="text-sm text-rose-500">{t("auth.resend.failed")}</p>}
    </div>
  );
}
