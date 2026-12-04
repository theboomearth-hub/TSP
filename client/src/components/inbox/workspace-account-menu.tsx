import { useRef } from "react";
import { Linkedin, SlidersHorizontal } from "lucide-react";
import { AccountMenu } from "@/components/dashboard/navbar";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { setClassicLayoutPreference } from "@/hooks/use-client-features";

export type AccountPanel = "settings" | "linkedin";

/**
 * The Inbox's account menu: the shared AccountMenu plus Quick settings and the LinkedIn connection, which used
 * to sit in the top bar and the side rail. Choosing a panel moves focus into it instead of back to the button.
 */
export function WorkspaceAccountMenu({ onOpenPanel }: Readonly<{ onOpenPanel: (panel: AccountPanel) => void }>) {
  const chosen = useRef<AccountPanel | null>(null);
  const choose = (panel: AccountPanel) => { chosen.current = panel; onOpenPanel(panel); };
  return (
    <AccountMenu
      layoutSwitch={{ label: "Switch to classic layout", onSelect: () => setClassicLayoutPreference(true) }}
      onCloseAutoFocus={event => {
        const panel = chosen.current;
        chosen.current = null;
        if (!panel) return;
        event.preventDefault();
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="panel-connector-${panel}"]`)?.focus());
      }}
      extraItems={<>
        <DropdownMenuItem onSelect={() => choose("settings")} data-testid="button-quick-settings">
          <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />Quick settings
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => choose("linkedin")} data-testid="button-account-linkedin">
          <Linkedin className="mr-2 h-4 w-4" aria-hidden="true" />LinkedIn connection
        </DropdownMenuItem>
      </>}
    />
  );
}
