"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authApi } from "../api/auth.api";
import { parseApiValidation } from "@/lib/validation";

export function useLogin() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  /** the address is right and not verified yet: the mail may have been lost */
  const [unverified, setUnverified] = useState("");

  async function login(email: string, password: string) {
    setLoading(true);
    setError("");
    setUnverified("");
    try {
      const res = await authApi.login({ email, password });
      
      // Bypass OTP if token is directly returned (e.g. for local test accounts)
      if (res.data.data?.token) {
        const next = searchParams.get("next");
        window.location.href = next ? decodeURIComponent(next) : "/";
        return;
      }
      
      const userId = res.data.data.userId;
      sessionStorage.setItem("pendingUserId", String(userId));
      const next = searchParams.get("next");
      router.push(next ? `/verify-otp?next=${encodeURIComponent(next)}` : "/verify-otp");
    } catch (err) {
      const message = parseApiValidation(err).message;
      setError(message);
      if (/verify your email/i.test(message)) setUnverified(email);
    } finally {
      setLoading(false);
    }
  }

  return { login, loading, error, unverified };
}