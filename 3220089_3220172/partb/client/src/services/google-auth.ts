import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  type UserCredential,
  signOut,
  setPersistence,
  browserLocalPersistence,
} from "firebase/auth";

import { firebaseAuth } from "./firebase";
import { getMe, login, type AuthUser } from "./api";

let googleAuthPromise: Promise<AuthUser> | null = null;
const REDIRECT_KEY = "skanare-google-redirect-v1";
const REDIRECT_MAX_AGE = 15 * 60 * 1000;
const tr = (en: string, el: string) => document.documentElement.lang === "el" ? el : en;

// Redirect must only be enabled when the Firebase helper is served from the
// storefront origin. Otherwise Safari's storage partitioning loses the result.
export function sameOriginGoogleAuth(): boolean {
  return location.protocol === "https:" &&
    firebaseAuth.app.options.authDomain === location.hostname;
}

export function prefersGoogleRedirect(): boolean {
  const ua = navigator.userAgent;
  const appleMobile = /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const safari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|OPR\/|Android/i.test(ua);
  return appleMobile || safari;
}

function clearGoogleRedirect(): void {
  try { sessionStorage.removeItem(REDIRECT_KEY); } catch { /* storage unavailable */ }
}

export function hasPendingGoogleRedirect(): boolean {
  try {
    const marker = JSON.parse(sessionStorage.getItem(REDIRECT_KEY) || "null");
    if (marker && marker.path === location.pathname &&
        Number.isFinite(marker.startedAt) && Date.now() >= marker.startedAt &&
        Date.now() - marker.startedAt <= REDIRECT_MAX_AGE) return true;
    if (marker && Date.now() - marker.startedAt > REDIRECT_MAX_AGE) clearGoogleRedirect();
  } catch { /* no redirect state */ }
  return false;
}

async function startGoogleRedirect(provider: GoogleAuthProvider): Promise<never> {
  if (!sameOriginGoogleAuth()) throw new Error("Google redirect is not configured.");
  await setPersistence(firebaseAuth, browserLocalPersistence);
  // Only a local, non-secret marker. Firebase owns the OAuth state, credential
  // exchange and validation. Never put tokens or an arbitrary return URL here.
  sessionStorage.setItem(REDIRECT_KEY, JSON.stringify({
    path: location.pathname, startedAt: Date.now(),
  }));
  try {
    await signInWithRedirect(firebaseAuth, provider);
    throw new Error("Google sign-in did not navigate.");
  } catch (error) {
    clearGoogleRedirect();
    throw error;
  }
}

// A restored back/forward-cache page can otherwise keep its disabled buttons
// and unresolved redirect promise. Reload to consume Firebase's result once.
export function recoverGooglePageOnBack(): void {
  window.addEventListener("pageshow", event => {
    if (event.persisted && hasPendingGoogleRedirect()) location.reload();
  });
}

// Never race a still-active OAuth request or start a second one. Give the
// user a clean way to reload the auth page if a browser leaves it waiting.
export function watchGoogleSignIn(status: HTMLElement | null): () => void {
  let retry: HTMLButtonElement | undefined;
  const timer = window.setTimeout(() => {
    if (!status || !status.isConnected) return;
    status.textContent = tr(
      "Google sign-in is taking longer than expected.",
      "Η σύνδεση μέσω Google καθυστερεί περισσότερο από το αναμενόμενο."
    );
    retry = document.createElement("button");
    retry.type = "button";
    retry.className = "auth-google";
    retry.textContent = tr("Try again or sign in with email", "Δοκίμασε ξανά ή συνδέσου με email");
    retry.addEventListener("click", () => location.reload(), { once: true });
    status.insertAdjacentElement("afterend", retry);
  }, 25000);
  return () => { window.clearTimeout(timer); retry?.remove(); };
}

function splitDisplayName(displayName: string | null | undefined) {
  const parts = String(displayName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return {
    firstName: parts[0] || "",
    lastName: parts.slice(1).join(" "),
  };
}

function googleAuthErrorMessage(error: unknown): string {
  const code = String((error as any)?.code || "");

  if (code === "auth/popup-closed-by-user") {
    return tr("Google sign-in was cancelled.", "Η σύνδεση μέσω Google ακυρώθηκε.");
  }

  if (code === "auth/popup-blocked") {
    return tr("Google sign-in could not open. Try again or sign in with email.", "Δεν άνοιξε η σύνδεση μέσω Google. Δοκίμασε ξανά ή συνδέσου με email.");
  }

  if (code === "auth/cancelled-popup-request") {
    return tr("Another Google sign-in is already in progress.", "Μια σύνδεση μέσω Google βρίσκεται ήδη σε εξέλιξη.");
  }

  if (code.startsWith("auth/")) {
    return tr("Google sign-in could not be completed. Try again or sign in with email.", "Δεν ολοκληρώθηκε η σύνδεση μέσω Google. Δοκίμασε ξανά ή συνδέσου με email.");
  }
  return error instanceof Error
    ? error.message
    : tr("Google sign-in failed.", "Η σύνδεση μέσω Google απέτυχε.");
}

function isTransientBackendError(error: unknown): boolean {
  const message = String(
    error instanceof Error
      ? error.message
      : (error as any)?.message || error || ""
  );
  // Both overloaded APIs and connectivity failures can happen after Google
  // successfully authenticates the account. They must not sign the user out.
  return /\b(408|429|500|502|503|504)\b|too many requests|failed to fetch|networkerror|network request failed/i.test(message);
}

async function syncGoogleUser(params: {
  email: string;
  idToken: string;
  firstName: string;
  lastName: string;
}): Promise<AuthUser> {
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await login(params);

      if (!response?.user) {
        throw new Error(
          "Google authentication succeeded, but the Skanare account could not be synchronized."
        );
      }

      return response.user;
    } catch (error) {
      lastError = error;

      if (!isTransientBackendError(error) || attempt === 3) {
        throw error;
      }

      await new Promise((resolve) =>
        window.setTimeout(resolve, attempt * 700)
      );
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Google account synchronization failed");
}

async function runGoogleAuth(): Promise<AuthUser> {
  const provider = new GoogleAuthProvider();

  // Always show the account chooser. This avoids silently reusing a stale
  // Google account and keeps Google auth independent from browser autofill
  // in the email/password form.
  provider.setCustomParameters({
    prompt: "select_account",
  });

  if (sameOriginGoogleAuth() && prefersGoogleRedirect()) {
    return startGoogleRedirect(provider);
  }

  // Start the popup directly in the click's call stack. Do not await storage,
  // network or API calls first: Safari may revoke transient user activation.
  let result: UserCredential;
  try {
    result = await signInWithPopup(firebaseAuth, provider);
  } catch (error) {
    if (sameOriginGoogleAuth() && (error as {code?: string})?.code === "auth/popup-blocked") {
      return startGoogleRedirect(provider);
    }
    throw error;
  }
  return finishGoogleAuth(result);
}

async function finishGoogleAuth(result: UserCredential): Promise<AuthUser> {
  // Firebase getAuth defaults to persistent browser storage. Normalize to the
  // existing SKANARE local persistence after the popup has completed.
  try { await setPersistence(firebaseAuth, browserLocalPersistence); }
  catch (error) { console.warn("Google sign-in persistence update failed", error); }

  const email = String(result.user.email || "").trim();

  if (!email) {
    await signOut(firebaseAuth).catch(() => undefined);
    throw new Error("Google did not return an email address.");
  }

  const {
    firstName,
    lastName,
  } = splitDisplayName(result.user.displayName);

  try {
    const token = await result.user.getIdToken(true);

    // Use one backend sync path for both "Sign in with Google" and
    // "Continue with Google" on registration. The backend login endpoint
    // creates the Firestore user on first Google login and returns the
    // existing user on later logins.
    return await syncGoogleUser({
      email,
      idToken: token,
      firstName,
      lastName,
    });
  } catch (error) {
    // The popup already authenticated the user with Firebase. NEVER sign out
    // an authenticated Google user just because /api/auth/login failed:
    // the old code made the orders appear briefly and then disappear.
    //
    // After logout an old CSRF cookie can sometimes reject the POST while
    // a read-only /auth/me request still works. Only accept a profile for
    // the same Firebase UID and email; never use a stale account's profile.
    if (firebaseAuth.currentUser?.uid === result.user.uid) {
      try {
        const profile = await getMe();
        if (
          profile?.uid === result.user.uid &&
          String(profile.email || "").toLowerCase() === email.toLowerCase()
        ) {
          return profile;
        }
      } catch {
        // An unavailable profile endpoint must not destroy Firebase auth.
      }
    }

    console.warn("Google authentication succeeded but account sync failed", {
      reason: googleAuthErrorMessage(error),
    });
    throw new Error(
      "Google sign-in succeeded, but your account details could not be loaded. " +
      "You are still signed in. Please retry in a moment."
    );
  }
}

export async function resumeGoogleSignIn(): Promise<AuthUser | null> {
  if (!hasPendingGoogleRedirect()) return null;
  try {
    const result = await getRedirectResult(firebaseAuth);
    if (!result) {
      // Do not mistake an older signed-in account for a completed OAuth flow.
      throw new Error(tr(
        "Google sign-in did not complete. Try again or sign in with email.",
        "Η σύνδεση μέσω Google δεν ολοκληρώθηκε. Δοκίμασε ξανά ή συνδέσου με email."
      ));
    }
    return await finishGoogleAuth(result);
  } finally {
    clearGoogleRedirect();
  }
}

export function signInWithGoogleAccount(): Promise<AuthUser> {
  if (!googleAuthPromise) {
    googleAuthPromise = runGoogleAuth()
      .finally(() => {
        googleAuthPromise = null;
      });
  }

  return googleAuthPromise;
}

export { googleAuthErrorMessage };
