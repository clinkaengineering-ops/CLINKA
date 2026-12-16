"use client";

// Who tried to share a phone number / email / link in chat (first warning;
// the message was not sent). A second attempt within 30 days bans the account,
// which then shows in the Bans section.
import { useEffect, useState } from "react";
import { Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { fetchContactWarnings, type ContactWarning } from "../api/admin.broadcast.api";

export function AdminContactWarnings() {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<ContactWarning[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchContactWarnings()
      .then(setRows)
      .catch((e: { message?: string }) => setError(e?.message ?? t("ui.requestFailed")));
  }, [t]);

  return (
    <Card className="overflow-hidden">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="font-bold">{t("adm.warn.title")}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{t("adm.warn.subtitle")}</p>
      </div>
      {error ? (
        <p className="p-4 text-sm text-rose-500">{error}</p>
      ) : rows == null ? (
        <p className="p-4 text-sm text-slate-500">{t("common.loading")}</p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-slate-500">{t("adm.warn.none")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500">
              <tr>
                <th className="text-start p-3 font-semibold">{t("adm.warn.user")}</th>
                <th className="text-start p-3 font-semibold">{t("adm.warn.role")}</th>
                <th className="text-start p-3 font-semibold">{t("adm.warn.date")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="p-3">
                    <p className="font-semibold">{w.user.name}</p>
                    <p className="text-xs text-slate-500">{w.user.email}</p>
                  </td>
                  <td className="p-3">{t(`adm.role.${w.user.role}`)}</td>
                  <td className="p-3 text-slate-500">
                    {new Date(w.createdAt).toLocaleString(lang === "ar" ? "ar-EG" : "en-US")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
