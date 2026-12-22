import { initializeApp, cert, getApps, applicationDefault, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import type { ApiConfig } from "./env.js";
import type { Logger } from "./logger.js";

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  firebase?: {
    sign_in_provider?: string;
  };
}

export interface FirebaseUserRecord {
  uid: string;
  email?: string;
  emailVerified: boolean;
  displayName?: string;
  photoURL?: string;
}

export interface AuthProvider {
  readonly configured: boolean;
  verifyIdToken(token: string, checkRevoked?: boolean): Promise<VerifiedFirebaseToken>;
  getUserByEmail(email: string): Promise<FirebaseUserRecord | null>;
  createUser(params: { email: string; emailVerified: boolean }): Promise<FirebaseUserRecord>;
  updateUser(uid: string, params: { emailVerified?: boolean }): Promise<FirebaseUserRecord>;
  createCustomToken(uid: string): Promise<string>;
}

function mapUserRecord(u: {
  uid: string;
  email?: string;
  emailVerified: boolean;
  displayName?: string;
  photoURL?: string;
}): FirebaseUserRecord {
  return {
    uid: u.uid,
    email: u.email,
    emailVerified: u.emailVerified,
    displayName: u.displayName,
    photoURL: u.photoURL,
  };
}

export function createFirebaseAuthProvider(config: ApiConfig, logger: Logger): AuthProvider {
  let firebaseApp: App | null = null;
  let firebaseAuth: Auth | null = null;

  const hasExplicitCreds = Boolean(
    config.firebase.projectId && config.firebase.clientEmail && config.firebase.privateKey,
  );
  const hasAdc = Boolean(config.firebase.credentialsPath);

  if (hasExplicitCreds || hasAdc) {
    try {
      const existing = getApps();
      if (existing.length > 0 && existing[0]) {
        firebaseApp = existing[0];
      } else if (hasExplicitCreds) {
        firebaseApp = initializeApp({
          credential: cert({
            projectId: config.firebase.projectId,
            clientEmail: config.firebase.clientEmail,
            privateKey: config.firebase.privateKey,
          }),
          projectId: config.firebase.projectId,
        });
      } else {
        firebaseApp = initializeApp({
          credential: applicationDefault(),
          projectId: config.firebase.projectId,
        });
      }
      firebaseAuth = getAuth(firebaseApp);
      logger.info("Firebase Admin SDK initialized", {
        projectId: config.firebase.projectId ?? "adc",
      });
    } catch (err) {
      logger.error("Failed to initialize Firebase Admin SDK", { error: err });
      firebaseAuth = null;
    }
  } else {
    logger.warn("Firebase Admin credentials not configured; auth verification will fail closed");
  }

  const requireAuth = (): Auth => {
    if (!firebaseAuth) {
      throw new Error("FIREBASE_NOT_CONFIGURED");
    }
    return firebaseAuth;
  };

  return {
    get configured() {
      return firebaseAuth !== null;
    },
    async verifyIdToken(token: string, checkRevoked = true): Promise<VerifiedFirebaseToken> {
      const auth = requireAuth();
      const decoded = await auth.verifyIdToken(token, checkRevoked);
      return {
        uid: decoded.uid,
        email: decoded.email,
        email_verified: decoded.email_verified,
        name: typeof decoded.name === "string" ? decoded.name : undefined,
        picture: decoded.picture,
        firebase: decoded.firebase
          ? { sign_in_provider: decoded.firebase.sign_in_provider }
          : undefined,
      };
    },
    async getUserByEmail(email: string): Promise<FirebaseUserRecord | null> {
      const auth = requireAuth();
      try {
        const record = await auth.getUserByEmail(email);
        return mapUserRecord(record);
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code === "auth/user-not-found") return null;
        throw err;
      }
    },
    async createUser(params): Promise<FirebaseUserRecord> {
      const auth = requireAuth();
      const record = await auth.createUser({
        email: params.email,
        emailVerified: params.emailVerified,
      });
      return mapUserRecord(record);
    },
    async updateUser(uid, params): Promise<FirebaseUserRecord> {
      const auth = requireAuth();
      const record = await auth.updateUser(uid, params);
      return mapUserRecord(record);
    },
    async createCustomToken(uid: string): Promise<string> {
      const auth = requireAuth();
      return auth.createCustomToken(uid);
    },
  };
}
