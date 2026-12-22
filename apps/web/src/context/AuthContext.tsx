import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { User as FirebaseUser } from "firebase/auth";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../lib/api/client";
import type { OtpRequestResult, OtpVerifyResult, User } from "../lib/api/types";
import {
  signInWithGoogle as firebaseGoogleSignIn,
  signInWithOtpCustomToken,
  signOutFirebase,
  subscribeToAuthToken,
} from "../lib/firebase";
import { isFirebaseConfigured } from "../lib/env";

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: User | null;
  loading: boolean;
  profileError: ApiError | null;
  firebaseReady: boolean;
  signInWithGoogle: () => Promise<void>;
  requestEmailOtp: (email: string) => Promise<OtpRequestResult>;
  verifyEmailOtp: (email: string, code: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<User | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<ApiError | null>(null);

  const loadProfile = useCallback(async () => {
    setProfileLoading(true);
    setProfileError(null);
    try {
      const me = await apiRequest<User>("/auth/me");
      setProfile(me);
    } catch (err: unknown) {
      setProfile(null);
      if (err instanceof ApiError) {
        setProfileError(err);
      } else {
        setProfileError(
          new ApiError({
            status: 0,
            code: "PROFILE_LOAD_FAILED",
            message: err instanceof Error ? err.message : "Failed to load user profile.",
            requestId: "client",
          }),
        );
      }
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToAuthToken((fbUser) => {
      setFirebaseUser(fbUser);
      setAuthResolved(true);
      if (fbUser) {
        void loadProfile();
      } else {
        setProfile(null);
        setProfileError(null);
      }
    });
    return unsubscribe;
  }, [loadProfile]);

  const signInWithGoogle = useCallback(async () => {
    await firebaseGoogleSignIn();
  }, []);

  const requestEmailOtp = useCallback(async (email: string): Promise<OtpRequestResult> => {
    return apiRequest<OtpRequestResult>("/auth/otp/request", {
      method: "POST",
      body: { email },
      auth: false,
    });
  }, []);

  const verifyEmailOtp = useCallback(async (email: string, code: string): Promise<void> => {
    const result = await apiRequest<OtpVerifyResult>("/auth/otp/verify", {
      method: "POST",
      body: { email, code },
      auth: false,
    });
    await signInWithOtpCustomToken(result.customToken);
    setProfile(result.user);
    setProfileError(null);
  }, []);

  const signOut = useCallback(async () => {
    await signOutFirebase();
    setProfile(null);
    setProfileError(null);
    qc.clear();
  }, [qc]);

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      profile,
      loading: !authResolved || (Boolean(firebaseUser) && profileLoading && !profile),
      profileError,
      firebaseReady: isFirebaseConfigured,
      signInWithGoogle,
      requestEmailOtp,
      verifyEmailOtp,
      refreshProfile: loadProfile,
      signOut,
    }),
    [
      authResolved,
      firebaseUser,
      loadProfile,
      profile,
      profileError,
      profileLoading,
      requestEmailOtp,
      signInWithGoogle,
      signOut,
      verifyEmailOtp,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
