"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldUser } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import { SpeedySiteLogo } from "@/components/theme/logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { MobileViewHandler } from "../helpers/mobileView";
import { DesktopSideContent } from "../helpers/sideContent";
import { browserClient } from "@/lib/db";

export default function Main() {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const router = useRouter();

  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(true);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [message, setMessage] = useState<string>("");

  useEffect(() => {
    let active = true;

    async function verifyInvite() {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const hash = window.location.hash;
        const hashParams = hash.startsWith("#") ? new URLSearchParams(hash.slice(1)) : null;

        const errDesc = hashParams?.get("error_description") || searchParams.get("error_description");
        if (errDesc) {
          if (active) setTokenError(errDesc.replace(/\+/g, " "));
          return;
        }

        const accessToken = hashParams?.get("access_token");
        const refreshToken = hashParams?.get("refresh_token");
        if (accessToken) {
          const { error } = await browserClient.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken ?? "",
          });
          window.history.replaceState({}, document.title, "/expert-invite");
          if (error) {
            if (active) setTokenError(error.message || "Invalid or expired invite link.");
            return;
          }
        } else {
          const tokenHash = searchParams.get("token_hash");
          const type = searchParams.get("type");
          if (tokenHash && type === "invite") {
            const { error } = await browserClient.auth.verifyOtp({
              token_hash: tokenHash,
              type: "invite",
            });
            window.history.replaceState({}, document.title, "/expert-invite");
            if (error) {
              if (active) setTokenError(error.message || "Invalid or expired invite link.");
              return;
            }
          }
        }

        const { data: sessionData, error: sessionError } = await browserClient.auth.getSession();
        if (sessionError || !sessionData.session) {
          if (active) {
            setTokenError("Invite link is invalid, expired, or has already been used.");
          }
          return;
        }
      } catch {
        if (active) {
          setTokenError("Unable to verify invite link. Please request a new invite.");
        }
      } finally {
        if (active) setVerifying(false);
      }
    }

    verifyInvite();
    return () => {
      active = false;
    };
  }, []);

  async function handleCompleteSignup(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setMessage("");

    if (!password) {
      setMessage("Provide a password");
      return;
    }
    if (password.length < 6) {
      setMessage("Minimum 6 characters needed");
      return;
    }
    if (password !== confirmPassword) {
      setMessage("Passwords do not match");
      return;
    }

    setLoading(true);
    try {
      const { data: userData, error: updateError } = await browserClient.auth.updateUser({
        password,
        ...(fullName.trim() ? { data: { full_name: fullName.trim() } } : {}),
      });

      if (updateError) {
        setMessage(updateError.message);
        return;
      }

      const userId = userData.user?.id;
      if (!userId) {
        setMessage("Unable to verify user account.");
        return;
      }

      const { data: profile, error: profileError } = await browserClient
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .single();

      if (profileError || profile?.role !== "expert") {
        setMessage("Your account does not have expert access. Please contact an administrator.");
        return;
      }

      router.replace("/dashboard");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen md:py-0 pb-15 w-full grid grid-cols-1 md:grid-cols-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white overflow-hidden relative">
      <div className="absolute right-10 top-5">
        <ThemeToggle />
      </div>

      <DesktopSideContent />

      <div className="flex flex-col md:justify-center items-center md:p-6 px-4 py-0">
        <MobileViewHandler />

        <div className="w-full max-w-md space-y-6">
          <div className="w-fit mb-6 md:hidden mx-auto">
            <SpeedySiteLogo theme={isDark ? "dark" : "light"} width={180} />
          </div>

          <div className="space-y-1 text-center md:text-left">
            <h1 className="text-2xl font-bold flex items-center justify-center md:justify-start gap-2">
              <ShieldUser className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
              Expert Account Setup
            </h1>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Set your password to accept your expert invitation and enter the dashboard.
            </p>
          </div>

          {verifying ? (
            <div className="p-6 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 text-sm text-gray-600 dark:text-gray-300">
              Verifying your invite link...
            </div>
          ) : tokenError ? (
            <div className="p-6 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 space-y-4">
              <p className="text-sm text-red-700 dark:text-red-300">{tokenError}</p>
              <div className="flex items-center gap-4 text-sm">
                <Link
                  href="/sign-in"
                  className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Go to Sign In
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleCompleteSignup} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">Display Name (optional)</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Jane Doe"
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  required
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">Confirm Password</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  required
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {message && (
                <p className="text-sm text-red-600 dark:text-red-400">{message}</p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-medium text-sm transition-colors cursor-pointer"
              >
                {loading ? "Setting up account..." : "Complete Setup"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
