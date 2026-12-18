import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let connectionTested = false;

export function getFirebaseClient(): {
  app: FirebaseApp;
  db: Firestore;
  auth: Auth;
} {
  if (!appInstance) {
    appInstance = initializeApp(firebaseConfig);
    dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
    authInstance = getAuth(appInstance);
  }
  return {
    app: appInstance,
    db: dbInstance!,
    auth: authInstance!,
  };
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (connectionTested) return true;
  connectionTested = true;
  try {
    const { db } = getFirebaseClient();
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission error on dummy 'test/connection' still confirms live reachability
    return true;
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const { auth } = getFirebaseClient();
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGoogle(): Promise<User> {
  const { auth } = getFirebaseClient();
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  const { auth } = getFirebaseClient();
  await signOut(auth);
}

export function subscribeFirebaseAuth(
  cb: (user: User | null, ready: boolean) => void,
): () => void {
  const { auth } = getFirebaseClient();
  return onAuthStateChanged(auth, (user) => {
    cb(user, true);
  });
}

export const FIREBASE_FREE_TIER_LIMITS = {
  dailyReads: '50,000 read units / day (4 KiB doc/index scans)',
  dailyWrites: '40,000 write units / day (1 KiB doc + indexed fields)',
  dailyRealtimeUpdates: '50,000 real-time push units / day (4 KiB / push)',
  resetSchedule: 'Daily reset at midnight Pacific Time (Spark / Free tier)',
  authCost: 'Google Authentication (signInWithPopup) included free',
};
