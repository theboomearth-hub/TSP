import { Link } from "wouter";
import { AppTourButton } from "@/components/app-tour";
import { HelpButton } from "@/components/help-panel";

/** The setup screens' header: the logo, Help and the app tour. Quiet, so setup itself leads. */
export function OnboardingHeader() {
  return (
    <header className="shrink-0 border-b border-border/60 bg-background/80 px-4 py-3 backdrop-blur sm:px-6">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4">
        <Link href="/"><span className="flex cursor-pointer items-center gap-2" data-testid="link-logo-onboarding">
          <img src="/logo-mark.png" alt="" className="h-7 w-7 rounded-md" aria-hidden="true" /><span className="font-heading text-base font-semibold tracking-tight">TheSocialPundit</span>
        </span></Link>
        <div className="flex items-center gap-2">
          <HelpButton />
          <AppTourButton />
        </div>
      </div>
    </header>
  );
}
