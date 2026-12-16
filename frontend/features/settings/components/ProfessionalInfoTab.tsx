"use client";

import { useEffect, useState } from "react";
import { Button, Card, Field, Input } from "@/components/UI";
import { IconCheck } from "@/components/Icons";
import { useAccountSettings } from "../hooks/useAccountSettings";
import { useI18n } from "@/i18n";

export function ProfessionalInfoTab() {
  const { t } = useI18n();
  const { me, loading, saving, error, save } = useAccountSettings();

  const [professionalHeadline, setProfessionalHeadline] = useState("");
  const [hourlyRateUSD, setHourlyRateUSD] = useState<string>("");
  const [startingProjectPriceUSD, setStartingProjectPriceUSD] = useState<string>("");
  const [yearsOfExperience, setYearsOfExperience] = useState<string>("");
  const [availabilityStatus, setAvailabilityStatus] = useState("AVAILABLE_NOW");

  useEffect(() => {
    if (me?.profile) {
      setProfessionalHeadline(me.profile.professionalHeadline ?? "");
      setHourlyRateUSD(me.profile.hourlyRateUSD?.toString() ?? "");
      setStartingProjectPriceUSD(me.profile.startingProjectPriceUSD?.toString() ?? "");
      setYearsOfExperience(me.profile.yearsOfExperience?.toString() ?? "");
      setAvailabilityStatus(me.profile.availabilityStatus ?? "AVAILABLE_NOW");
    }
  }, [me?.profile]);

  if (loading) {
    return <Card className="p-6 text-sm text-slate-500">Loading...</Card>;
  }

  async function handleSave() {
    await save({
      professionalHeadline: professionalHeadline || null,
      hourlyRateUSD: hourlyRateUSD ? Number(hourlyRateUSD) : null,
      startingProjectPriceUSD: startingProjectPriceUSD ? Number(startingProjectPriceUSD) : null,
      yearsOfExperience: yearsOfExperience ? Number(yearsOfExperience) : null,
      availabilityStatus,
    });
  }

  return (
    <Card className="p-6">
      <h2 className="font-bold">{t("set.proInfo")}</h2>
      <p className="text-sm text-slate-500">Update your professional details, pricing, and availability.</p>
      {error && <p className="mt-2 text-sm text-rose-500">{error}</p>}

      <div className="mt-6 grid sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <Field label={t("set.headline")}>
            <Input
              value={professionalHeadline}
              onChange={(e) => setProfessionalHeadline(e.target.value)}
              placeholder="e.g. Senior Structural Engineer at Dar Al-Handasah"
            />
          </Field>
        </div>

        <Field label={t("set.years")}>
          <Input
            type="number"
            min="0"
            value={yearsOfExperience}
            onChange={(e) => setYearsOfExperience(e.target.value)}
            placeholder="e.g. 10"
          />
        </Field>

        <Field label={t("set.availability")}>
          <select
            value={availabilityStatus}
            onChange={(e) => setAvailabilityStatus(e.target.value)}
            className="w-full h-11 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-electric-500/30"
          >
            <option value="AVAILABLE_NOW">{t("avail.AVAILABLE_NOW")}</option>
            <option value="OPEN_TO_WORK">{t("avail.OPEN_TO_WORK")}</option>
            <option value="AVAILABLE_NEXT_WEEK">{t("avail.AVAILABLE_NEXT_WEEK")}</option>
            <option value="AVAILABLE_NEXT_MONTH">{t("avail.AVAILABLE_NEXT_MONTH")}</option>
            <option value="UNAVAILABLE">Unavailable / Busy</option>
          </select>
        </Field>

        <Field label={t("set.hourly")}>
          <Input
            type="number"
            min="0"
            value={hourlyRateUSD}
            onChange={(e) => setHourlyRateUSD(e.target.value)}
            placeholder="e.g. 50"
          />
        </Field>

        <Field label={t("set.startingBudget")}>
          <Input
            type="number"
            min="0"
            value={startingProjectPriceUSD}
            onChange={(e) => setStartingProjectPriceUSD(e.target.value)}
            placeholder="e.g. 1000"
          />
        </Field>
      </div>

      <div className="mt-6 flex justify-end gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            if (me?.profile) {
              setProfessionalHeadline(me.profile.professionalHeadline ?? "");
              setHourlyRateUSD(me.profile.hourlyRateUSD?.toString() ?? "");
              setStartingProjectPriceUSD(me.profile.startingProjectPriceUSD?.toString() ?? "");
              setYearsOfExperience(me.profile.yearsOfExperience?.toString() ?? "");
              setAvailabilityStatus(me.profile.availabilityStatus ?? "AVAILABLE_NOW");
            }
          }}
        >
          Cancel
        </Button>
        <Button
          disabled={saving}
          onClick={handleSave}
          icon={<IconCheck width={14} height={14} />}
        >
          {saving ? "Saving..." : "Save changes"}
        </Button>
      </div>
    </Card>
  );
}
