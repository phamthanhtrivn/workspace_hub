"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { OTP_RESEND_COOLDOWN_SEC } from "../types/settings.enums";
import {
  useSendPasswordOtpMutation,
  useSetFirstPasswordMutation,
  useUpdatePasswordMutation,
  useUserProfileQuery,
} from "../hooks/useUserSettingQueries";
import { getUserSettingErrorMessage } from "../utils/user-setting-error";
import { QueryFeedback } from "@/components/common/query-feedback";
import { useSettingsDraft } from "../hooks/use-settings-draft";
import { UserSettingTab } from "../types/settings.enums";
import PasswordInput from "./password-input";
import { SettingInput } from "./ui/setting-form-controls";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "next/navigation";
import { useDispatch } from "react-redux";
import { useQueryClient } from "@tanstack/react-query";
import { clearCredentials } from "@/store/auth/auth-slice";
import { logoutApi } from "@/features/auth/api/auth.api";
import { AuthRouteTarget } from "@/features/auth/types/auth.constants";

interface PasswordForm {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

const EMPTY_PW_FORM: PasswordForm = {
  currentPassword: "",
  newPassword: "",
  confirmPassword: "",
};

const PasswordTab = React.memo(function PasswordTab() {
  const router = useRouter();
  const dispatch = useDispatch();
  const queryClient = useQueryClient();
  const profileQuery = useUserProfileQuery();
  const { data: profileResponse, isLoading } = profileQuery;
  const sendOtpMutation = useSendPasswordOtpMutation();
  const setFirstPasswordMutation = useSetFirstPasswordMutation();
  const updatePasswordMutation = useUpdatePasswordMutation();

  const [pwForm, setPwForm] = useState<PasswordForm>(EMPTY_PW_FORM);
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});

  // OTP flow state — only active for Google users (hasPassword === false)
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const signInAgain = async (message: string) => {
    setPwForm(EMPTY_PW_FORM);
    setOtp("");
    setOtpSent(false);
    try { await logoutApi(); } catch { /* The password operation already revoked server sessions. */ }
    dispatch(clearCredentials());
    await queryClient.cancelQueries();
    queryClient.clear();
    toast.success(message);
    router.replace(AuthRouteTarget.LOGIN);
  };

  useEffect(
    () => () => {
      if (cooldownRef.current) clearInterval(cooldownRef.current);
    },
    [],
  );

  const startCooldown = useCallback(() => {
    setOtpCooldown(OTP_RESEND_COOLDOWN_SEC);
    cooldownRef.current = setInterval(() => {
      setOtpCooldown((prev) => {
        if (prev <= 1) {
          clearInterval(cooldownRef.current!);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  const updatePwField = (field: keyof PasswordForm, value: string) => {
    setPwForm((f) => ({ ...f, [field]: value }));
    setPwErrors((e) => ({ ...e, [field]: "" }));
  };

  const validateForm = (hasPassword: boolean): boolean => {
    const errs: Record<string, string> = {};

    if (hasPassword && !pwForm.currentPassword) {
      errs.currentPassword = "Current password is required";
    }
    if (!pwForm.newPassword) {
      errs.newPassword = "New password is required";
    } else if (pwForm.newPassword.length < 8) {
      errs.newPassword = "Password must be at least 8 characters";
    }
    if (!pwForm.confirmPassword) {
      errs.confirmPassword = "Please confirm your new password";
    } else if (pwForm.newPassword !== pwForm.confirmPassword) {
      errs.confirmPassword = "Passwords do not match";
    }
    if (!hasPassword && !otp) {
      errs.otp = "OTP is required";
    }

    setPwErrors(errs);
    if (Object.keys(errs).length) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-settings-pane] [aria-invalid="true"]')?.focus());
    return Object.keys(errs).length === 0;
  };

  const handleSendOtp = () => {
    sendOtpMutation.mutate(undefined, {
      onSuccess: () => {
        setOtpSent(true);
        startCooldown();
        toast.success("OTP sent! Check your email.");
      },
      onError: (error) => {
        toast.error(
          getUserSettingErrorMessage(
            error,
            "Failed to send OTP. Please try again.",
          ),
        );
      },
    });
  };

  const handleSetFirstPassword = () => {
    if (!validateForm(false)) return;

    setFirstPasswordMutation.mutate(
      {
        otp,
        newPassword: pwForm.newPassword,
        confirmPassword: pwForm.confirmPassword,
      },
      {
        onSuccess: () => signInAgain("Password set successfully. Please sign in again."),
        onError: (error) => {
          toast.error(
            getUserSettingErrorMessage(
              error,
              "Failed to set password. Please try again.",
            ),
          );
        },
      },
    );
  };

  const handleUpdatePassword = () => {
    if (!validateForm(true)) return;

    updatePasswordMutation.mutate(
      {
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
        confirmPassword: pwForm.confirmPassword,
      },
      {
        onSuccess: () => signInAgain("Password updated. Please sign in again."),
        onError: (error) => {
          toast.error(
            getUserSettingErrorMessage(error, "Failed to update password."),
          );
        },
      },
    );
  };

  useSettingsDraft(UserSettingTab.PASSWORD, {
    dirty: Boolean(otp || Object.values(pwForm).some(Boolean)),
    pending: sendOtpMutation.isPending || setFirstPasswordMutation.isPending || updatePasswordMutation.isPending,
    discard: () => { setPwForm(EMPTY_PW_FORM); setOtp(""); setPwErrors({}); },
  });
  if (!profileResponse?.data) return <QueryFeedback label="account security" pending={isLoading} error={profileQuery.isError} retrying={profileQuery.isFetching} onRetry={() => profileQuery.refetch()} />;
  if (isLoading) {
    return (
      <div role="status" className="flex h-full min-h-[300px] items-center justify-center">
        <Spinner size={32} />
      <span className="sr-only">Loading…</span></div>
    );
  }

  const hasPassword = profileResponse?.data?.hasPassword ?? false;
  const email = profileResponse?.data?.email ?? "";

  return (
    <div className="space-y-5 animate-in fade-in slide-in-from-bottom-2">
      {/* Warning banner — only for Google users without a password */}
      {!hasPassword && (
        <div className="mt-0 flex items-start gap-3 rounded-panel border border-warning-outline bg-warning-soft px-4 py-3 md:mt-2">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning-content" />
          <div>
            <p className="text-sm font-semibold text-warning-content">
              Your account doesn&apos;t have a password yet
            </p>
            <p className="text-xs text-warning-content mt-0.5">
              Set a password to sign in with your email as well as Google. Keep your verification codes private.
            </p>
          </div>
        </div>
      )}

      {/* Section header */}
      <div className="flex items-center gap-2">
        {hasPassword ? (
          <ShieldCheck className="h-5 w-5 text-link" />
        ) : (
          <KeyRound className="h-5 w-5 text-warning-content" />
        )}
        <h3 className="text-section-title font-semibold text-foreground">
          {hasPassword ? "Change password" : "Set a password"}
        </h3>
      </div>

      {hasPassword ? (
        /* ── Branch A: Change password (user already has one) ── */
        <div className="space-y-3">
          <PasswordInput
            id="current-password"
            label="Current password"
            value={pwForm.currentPassword}
            onChange={(v) => updatePwField("currentPassword", v)}
            placeholder="Enter your current password"
            error={pwErrors.currentPassword}
          />
          <PasswordInput
            id="new-password-a"
            label="New password"
            value={pwForm.newPassword}
            onChange={(v) => updatePwField("newPassword", v)}
            placeholder="Min. 8 characters"
            error={pwErrors.newPassword}
          />
          <PasswordInput
            id="confirm-password-a"
            label="Confirm new password"
            value={pwForm.confirmPassword}
            onChange={(v) => updatePwField("confirmPassword", v)}
            placeholder="Re-enter new password"
            error={pwErrors.confirmPassword}
          />
          <Button aria-busy={updatePasswordMutation.isPending || undefined}
            id="update-password-btn"
            onClick={handleUpdatePassword}
            disabled={updatePasswordMutation.isPending}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-control border border-primary bg-card text-sm font-semibold text-link transition hover:bg-primary hover:text-primary-foreground disabled:opacity-70 cursor-pointer"
          >
            {updatePasswordMutation.isPending ? (
              <Spinner tone="inherit" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
            {updatePasswordMutation.isPending
              ? "Updating..."
              : "Update password"}
          </Button>
        </div>
      ) : (
        /* ── Branch B: Set first password (Google users — OTP required) ── */
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            We&apos;ll send a one-time code to{" "}
            <span className="break-all font-semibold text-foreground">{email} </span> to
            verify it&apos;s you before setting a password.
          </p>

          {/* OTP trigger / countdown */}
          <div className="flex flex-wrap items-center gap-3">
            <Button aria-busy={sendOtpMutation.isPending || undefined}
              id="send-otp-btn"
              type="button"
              variant="outline"
              onClick={handleSendOtp}
              disabled={sendOtpMutation.isPending || otpCooldown > 0}
              className="flex shrink-0 items-center gap-2 rounded-control border border-input bg-card px-4 py-2 text-sm font-semibold text-foreground transition hover:border-primary hover:text-link disabled:opacity-60 cursor-pointer"
            >
              {sendOtpMutation.isPending && (
                <Spinner />
              )}
              {otpCooldown > 0
                ? `Resend in ${otpCooldown}s`
                : otpSent
                  ? "Resend OTP"
                  : "Send OTP to email"}
            </Button>
            {otpSent && (
              <p className="text-xs text-success-content font-medium">
                Code sent ✓
              </p>
            )}
          </div>

          {/* OTP input — revealed after first send */}
          {otpSent && (
            <SettingInput
              id="otp-input"
              label="One-time code"
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => {
                setOtp(e.target.value.replace(/\D/g, ""));
                setPwErrors((er) => ({ ...er, otp: "" }));
              }}
              placeholder="6-digit code"
              error={pwErrors.otp}
              className="w-40 max-w-full text-center font-semibold tracking-widest"
            />
          )}

          <PasswordInput
            id="new-password-b"
            label="New password"
            value={pwForm.newPassword}
            onChange={(v) => updatePwField("newPassword", v)}
            placeholder="Min. 8 characters"
            error={pwErrors.newPassword}
          />
          <PasswordInput
            id="confirm-password-b"
            label="Confirm new password"
            value={pwForm.confirmPassword}
            onChange={(v) => updatePwField("confirmPassword", v)}
            placeholder="Re-enter new password"
            error={pwErrors.confirmPassword}
          />

          <Button aria-busy={setFirstPasswordMutation.isPending || undefined}
            id="set-password-btn"
            onClick={handleSetFirstPassword}
            disabled={setFirstPasswordMutation.isPending || !otpSent}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-control bg-warning px-4 py-2.5 text-sm font-semibold text-warning-foreground transition hover:bg-warning disabled:opacity-60 cursor-pointer"
          >
            {setFirstPasswordMutation.isPending ? (
              <Spinner tone="inherit" />
            ) : (
              <ShieldCheck className="h-4 w-4" />
            )}
            {setFirstPasswordMutation.isPending
              ? "Setting password..."
              : "Set password"}
          </Button>
        </div>
      )}
    </div>
  );
});

export default PasswordTab;
