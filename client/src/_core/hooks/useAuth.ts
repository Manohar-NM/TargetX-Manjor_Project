import { trpc } from "@/lib/trpc";
import { clearStoredAuthToken } from "@/lib/authToken";
import { useCallback } from "react";

export function useAuth() {
  const utils = trpc.useUtils();
  const { data: user, isLoading: loading, error } = trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });

  const logoutMutation = trpc.auth.logout.useMutation();

  const logout = useCallback(async () => {
    try {
      await logoutMutation.mutateAsync();
    } catch (e) {
      console.error("Logout failed", e);
    } finally {
      clearStoredAuthToken();
      utils.auth.me.setData(undefined, null);
      await utils.auth.me.invalidate();
    }
  }, [logoutMutation, utils]);

  return {
    user: user ?? null,
    loading,
    error: error ?? null,
    isAuthenticated: Boolean(user),
    logout,
  };
}
