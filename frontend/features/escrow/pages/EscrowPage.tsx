"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/UI";
import useAuthStore from "@/store/authStore";
import { useI18n } from "@/i18n";

export function EscrowPage() {
  const { t } = useI18n();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);

  useEffect(() => {
    if (user?.role === "ENGINEER") {
      router.replace("/balance");
      return;
    }
    router.replace("/projects");
  }, [router, user?.role]);

  return (
    <Card className="mx-auto max-w-4xl p-8 text-center text-slate-500">
      {t("pay.redirecting")}
    </Card>
  );
}