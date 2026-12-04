import { useEffect, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CARD, ENTER, H1, LEAD, PILL } from "@/components/calm-ui";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { track } from "@/lib/analytics-consent";

/** The browser's time zone, so the first digest arrives at 9:00 local time. */
function browserTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

interface CompleteRegistrationProps {
  existingFirstName?: string | null;
  existingLastName?: string | null;
  existingName?: string | null;
}

/**
 * Finishes the account without a form: the name comes from sign-up and the time zone from the
 * browser. Industry and market are no longer asked here; Pundit infers them during setup.
 */
export default function CompleteRegistrationPage({ existingFirstName, existingLastName, existingName }: CompleteRegistrationProps) {
  const [, setLocation] = useLocation();
  const nameParts = (existingName || "").trim().split(/\s+/).filter(Boolean);
  const firstName = existingFirstName || nameParts[0] || "User";
  const lastName = existingLastName || nameParts.slice(1).join(" ") || "Member";

  const registration = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/complete-registration", { firstName, lastName, timeZone: browserTimeZone() }),
    onSuccess: async () => {
      track("registration_complete");
      await queryClient.invalidateQueries({ queryKey: ["/api/me"] });
      await queryClient.refetchQueries({ queryKey: ["/api/me"] });
      setLocation("/dashboard");
    },
  });

  // Once per visit, including React's development double-mount.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    registration.mutate();
  }, [registration]);

  const message = registration.error instanceof Error ? registration.error.message : "";
  const accountMissing = message.includes("not found");

  return (
    // The same calm surface as sign-up and setup, so the verification link lands somewhere familiar.
    <div className="flex min-h-[100dvh] items-center justify-center bg-muted/30 px-4 py-10">
      {registration.isError ? (
        <div role="alert" className={cn(CARD, "w-full max-w-md p-6 text-center sm:p-10")}>
          <h1 className={H1}>{accountMissing ? "We couldn't find your account" : "We couldn't finish your account"}</h1>
          <p className={cn(LEAD, "mt-3")}>{accountMissing ? "Please sign up again." : "Please try again in a moment."}</p>
          <div className="mt-8">
            {accountMissing
              ? <Button asChild size="lg" className={cn(PILL, "w-full")}><Link href="/sign-up">Sign up again</Link></Button>
              : <Button type="button" size="lg" className={cn(PILL, "w-full")} onClick={() => registration.mutate()} disabled={registration.isPending}>Try again</Button>}
          </div>
        </div>
      ) : (
        <div role="status" className={cn("flex flex-col items-center gap-5 text-center", ENTER)}>
          <img src="/logo-mark.png" alt="" aria-hidden="true" className="h-12 w-12 rounded-card" />
          <p className="font-heading text-xl font-semibold tracking-tight text-foreground">Setting up your account…</p>
        </div>
      )}
    </div>
  );
}
