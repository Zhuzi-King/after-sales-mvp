"use client";

import { signOut } from "next-auth/react";
import { useRouter } from "next/navigation";

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      className="logout-button"
      type="button"
      onClick={async () => {
        await signOut({ redirect: false });
        router.refresh();
      }}
    >
      退出登录
    </button>
  );
}
