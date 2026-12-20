"use client";
import { signOut } from "next-auth/react";
import type { Account } from "./cloud";
import type { Section } from "./library";
import { Studio } from "./studio";
export function Web({
  initial,
  account,
  loginEnabled,
}: {
  initial: Section;
  account: Account | null;
  loginEnabled: boolean;
}) {
  return (
    <Studio
      key={account?.id ?? "guest"}
      initial={initial}
      account={account}
      loginEnabled={loginEnabled}
      logout={async () => {
        await signOut({ callbackUrl: "/login" });
      }}
    />
  );
}
