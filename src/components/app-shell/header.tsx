import {
  useActiveAuthProvider,
  useLogout,
  useTranslate,
} from "@refinedev/core";
import { resolveNocoBaseSettingsUrl } from "@nocobase/portal-sdk/runtime";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/components/dingze/notification-bell";
import { DisplayRadioGroups } from "@/components/dingze/display-menu";
import { ShortcutsDialog } from "@/pages/projects/components/status-bar";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { UserAvatar } from "@/components/app-shell/user-avatar";
import { UserInfo } from "@/components/app-shell/user-info";
import { CanAccess } from "@/components/access-control/can-access";
import { useSidebar, SidebarTrigger } from "@/components/ui/sidebar";
import { ALargeSmall, Keyboard, KeyRound, LogOutIcon, SettingsIcon } from "lucide-react";
import { Link } from "react-router";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Brand } from "@/components/app-shell/brand";
import { extensionUserMenuItems } from "@/app/extensions";

const pluginSettingsResource = {
  name: "plugin-settings",
  meta: {
    acl: {
      type: "snippet",
      name: "pm.*",
    },
  },
} as const;

export const Header = () => {
  const { isMobile } = useSidebar();

  return (
    <header
      className={cn(
        "sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between border-b border-border/70 backdrop-blur-xl transition-colors duration-(--duration-fast)",
        isMobile ? "gap-2 bg-background/85 px-3" : "gap-4 bg-background/80 px-4"
      )}
    >
      <SidebarTrigger className="size-9 rounded-xl text-muted-foreground hover:text-foreground" />
      {isMobile ? <Brand logoClassName="h-6" /> : null}
      <div className={cn("flex shrink-0 items-center", isMobile ? "gap-1" : "gap-2")}>
        <SettingsLink className={isMobile ? "size-9" : undefined} />
        <NotificationBell className={isMobile ? "size-9" : undefined} />
        <UserDropdown />
      </div>
    </header>
  );
};

function SettingsLink({ className }: { className?: string }) {
  const translate = useTranslate();
  const label = translate("shell.settings", "Settings");

  return (
    <CanAccess resourceItem={pluginSettingsResource}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              render={
                <a
                  href={resolveNocoBaseSettingsUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
              variant="outline"
              size="icon"
              className={cn(
                "size-10 rounded-xl border-border/70 bg-background/60",
                className
              )}
            >
              <SettingsIcon />
              <span className="sr-only">{label}</span>
            </Button>
          }
        />
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </CanAccess>
  );
}

export const UserDropdown = () => {
  const { mutate: logout, isPending: isLoggingOut } = useLogout();
  const [shortcuts, setShortcuts] = useState(false);
  const translate = useTranslate();

  const authProvider = useActiveAuthProvider();

  if (!authProvider?.getIdentity) {
    return null;
  }

  return (
    <>
    <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="账号与显示设置" className="rounded-full outline-none transition-transform duration-(--duration-fast) ease-(--ease-snappy) focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-95">
        <UserAvatar />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 p-2">
        <div className="px-2 py-2">
          <UserInfo />
        </div>
        {extensionUserMenuItems.map(({ id, Component }) => (
          <Component key={id} />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="min-h-9 gap-2 px-2">
            <ALargeSmall /> 显示设置
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-52">
            <DisplayRadioGroups />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem className="min-h-9 cursor-pointer gap-2 px-2" onClick={() => setShortcuts(true)}>
          <Keyboard /> 快捷键
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-9 cursor-pointer gap-2 px-2" render={<Link to="/settings#password" />}>
          <KeyRound /> 修改密码
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={isLoggingOut}
          className="mt-1 min-h-9 cursor-pointer gap-2 px-2 text-muted-foreground focus:text-foreground"
          onClick={() => {
            logout();
          }}
        >
          <LogOutIcon />
          <span>
            {isLoggingOut
              ? translate("auth.signingOut", "Signing out...")
              : translate("auth.signOut", "Sign out")}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  );
};

Header.displayName = "Header";
