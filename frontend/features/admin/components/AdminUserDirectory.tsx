"use client";

import { useState } from "react";
import { Card, Button, Badge } from "@/components/UI";
import { IconSearch } from "@/components/Icons";
import { lookupAdminUser, impersonateUserAdmin, updateProfileAdmin } from "../api/admin.api";
import { useI18n } from "@/i18n";

function axiosMessage(err: unknown): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message ?? e?.message ?? "Request failed";
}

export function AdminUserDirectory() {
  const { t } = useI18n();
  const [identifier, setIdentifier] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<any | null>(null);
  
  const [bio, setBio] = useState("");
  const [specialty, setSpecialty] = useState<"CIVIL" | "ARCHITECTURAL">("CIVIL");
  const [updating, setUpdating] = useState(false);

  const [searchResults, setSearchResults] = useState<any[]>([]);

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!identifier.trim()) return;
    
    setLoading(true);
    setError(null);
    setUser(null);
    setSearchResults([]);
    
    try {
      const users = await lookupAdminUser(identifier);
      if (users.length === 0) {
        setError("No users found matching that criteria");
      } else if (users.length === 1) {
        setUser(users[0]);
      } else {
        setSearchResults(users);
      }
    } catch (err) {
      setError(axiosMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleImpersonate = async () => {
    if (!user) return;
    try {
      await impersonateUserAdmin(user.id);
      window.location.href = "/dashboard"; // Reload app with new token
    } catch (err) {
      setError(axiosMessage(err));
    }
  };

  const handleUpdateProfile = async () => {
    if (!user) return;
    setUpdating(true);
    try {
      await updateProfileAdmin(user.id, { bio, specialty });
      alert("Profile updated successfully!");
    } catch (err) {
      setError(axiosMessage(err));
    } finally {
      setUpdating(false);
    }
  };

  return (
    <Card className="p-0 overflow-hidden">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="font-bold">{t("adx.ud.title")}</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          {t("adx.ud.sub")}
        </p>
      </div>

      <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50">
        <form onSubmit={handleSearch} className="flex gap-2 max-w-md">
          <div className="relative flex-1">
            <IconSearch
              width={14}
              height={14}
              className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={t("adx.ud.searchPh")}
              className="w-full h-10 ps-9 pe-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <Button type="submit" disabled={loading || !identifier.trim()}>
            {loading ? "Searching..." : "Search"}
          </Button>
        </form>
        {error && <p className="mt-2 text-sm text-rose-500">{error}</p>}
      </div>

      {searchResults.length > 0 && !user && (
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2 max-h-80 overflow-y-auto bg-slate-50 dark:bg-slate-900/20">
          <p className="text-xs font-semibold text-slate-500 uppercase mb-2">Select a user ({searchResults.length} found)</p>
          {searchResults.map((u) => (
            <div
              key={u.id}
              className="p-3 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 hover:border-electric-500 cursor-pointer transition-colors"
              onClick={() => {
                setUser(u);
                setSearchResults([]);
              }}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-semibold">{u.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{u.email}</p>
                </div>
                <div className="text-right">
                  <Badge color="slate" className="mb-1">{u.role}</Badge>
                  <p className="text-xs text-slate-400 font-mono">ID: {u.id.substring(0, 8)}...</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {user && (
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-4">
            <h3 className="font-semibold border-b border-slate-200 dark:border-slate-800 pb-2">
              {t("adx.ud.details")}
            </h3>
            <div className="text-sm space-y-2">
              <p><span className="font-semibold">ID:</span> {user.id}</p>
              <p><span className="font-semibold">Name:</span> {user.name}</p>
              <p><span className="font-semibold">Email:</span> {user.email}</p>
              <p><span className="font-semibold">Role:</span> <Badge>{user.role}</Badge></p>
            </div>
            
            {user.wallet && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="font-semibold text-sm">{t("adx.ud.wallet")}</h4>
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded">
                    <div className="text-xs text-slate-500 uppercase">{t("adx.ud.available")}</div>
                    <div className="font-mono text-emerald-600 dark:text-emerald-400 font-medium">${Number(user.wallet.availableBalance).toFixed(2)}</div>
                  </div>
                  <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded">
                    <div className="text-xs text-slate-500 uppercase">{t("adx.ud.pending")}</div>
                    <div className="font-mono text-amber-600 dark:text-amber-400 font-medium">${Number(user.wallet.pendingBalance).toFixed(2)}</div>
                  </div>
                  <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded">
                    <div className="text-xs text-slate-500 uppercase">Held (Dispute)</div>
                    <div className="font-mono text-rose-600 dark:text-rose-400 font-medium">${Number(user.wallet.heldByDispute).toFixed(2)}</div>
                  </div>
                </div>
              </div>
            )}
            
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
              <Button onClick={handleImpersonate} variant="secondary" className="w-full">
                Login as {user.name}
              </Button>
              <p className="text-xs text-slate-500 mt-2 text-center">
                Warning: This will end your current admin session.
              </p>
            </div>
          </div>

          {user.role === "ENGINEER" && (
            <div className="space-y-4 border-s border-slate-200 dark:border-slate-800 ps-6">
              <h3 className="font-semibold border-b border-slate-200 dark:border-slate-800 pb-2">
                {t("adx.ud.update")}
              </h3>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">
                    {t("adm.bc.specialty")}
                  </label>
                  <select
                    value={specialty}
                    onChange={(e) => setSpecialty(e.target.value as any)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  >
                    <option value="CIVIL">CIVIL</option>
                    <option value="ARCHITECTURAL">ARCHITECTURAL</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">
                    {t("set.bio")}
                  </label>
                  <textarea
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm resize-none"
                    rows={3}
                  />
                </div>
                <Button onClick={handleUpdateProfile} disabled={updating}>
                  {updating ? "Saving..." : "Save Profile"}
                </Button>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h4 className="text-xs font-semibold text-rose-500">{t("adx.ud.ops")}</h4>
                <Button 
                  variant="danger" 
                  size="sm" 
                  onClick={() => {
                    if (!user.profile?.id) {
                      alert("Engineer profile not found");
                      return;
                    }
                    const amount = prompt("Enter amount to freeze (USD):");
                    if (!amount || isNaN(Number(amount))) return;
                    const reason = prompt("Enter reason for freezing balance:");
                    if (!reason) return;
                    import("../api/admin.api").then((api) => {
                      api.manualFreeze(user.profile.id, Number(amount), reason).then(() => {
                        alert("Balance frozen successfully");
                      }).catch((err) => {
                        alert(err.response?.data?.message ?? err.message ?? "Failed to freeze balance");
                      });
                    });
                  }}
                >
                  {t("adx.ud.freeze")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
