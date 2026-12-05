# Google Sign-In — same-origin production rollout

The store is hosted on Nginx, not Firebase Hosting. Follow Firebase's [reverse-proxy option](https://firebase.google.com/docs/auth/web/redirect-best-practices#proxy-auth-requests) before changing the frontend auth domain.

## 1. Configure Firebase / Google

- Firebase Authentication > Settings > Authorized domains: ensure `skanare.com` exists.
- Google Cloud > Google Auth Platform > Clients: edit the **existing** Web OAuth client used by Firebase Google provider. Keep all existing origins and redirect URIs.
- Add authorized JavaScript origin `https://skanare.com` and authorized redirect URI `https://skanare.com/__/auth/handler`. Do not remove the Firebase-hosted callback.
- Google Auth Platform > Branding: set app name SKANARE, actual logo, support email, homepage, privacy policy and terms URLs. Include skanare.com as an authorized domain and complete any required brand verification. Do not create a new Firebase project, OAuth client or user.

## 2. Add the Nginx proxy

In the existing HTTPS server block for skanare.com (not the go.skanare.com QR service), add the contents of `docs/nginx/firebase-auth.conf`. Inspect existing location blocks and security headers first. Back up the configuration; do not replace the site block. The proxy must be transparent, not an HTTP redirect.

Run `sudo nginx -t` and `sudo systemctl reload nginx` only if validation passes. Verify that handler and iframe scripts are actually Firebase helper scripts, not the storefront HTML or a 301/302 to firebaseapp.com. Check the browser CSP allows Firebase and Google helper resources and same-origin frames.

Examples:
```bash
curl -fsS https://skanare.com/__/auth/handler.js -o /tmp/skanare-auth-handler.js
curl -fsS https://qrcode-zxfxi9.firebaseapp.com/__/auth/handler.js -o /tmp/firebase-auth-handler.js
cmp /tmp/skanare-auth-handler.js /tmp/firebase-auth-handler.js
curl -fsS https://skanare.com/__/auth/iframe.js -o /tmp/skanare-auth-iframe.js
curl -fsS https://qrcode-zxfxi9.firebaseapp.com/__/auth/iframe.js -o /tmp/firebase-auth-iframe.js
cmp /tmp/skanare-auth-iframe.js /tmp/firebase-auth-iframe.js
```

## 3. Activate the existing GitHub Actions variable

Only after steps 1 and 2, change repository Settings > Secrets and variables > Actions > Variables > `VITE_FIREBASE_AUTH_DOMAIN` to `skanare.com` (hostname only). No new secret, API key, app ID or service account is required. The existing CI build reads this variable. Merge the reviewed change to main to build and deploy it. A variable change alone does not deploy.

## 4. Verify

- Fresh Safari on iPhone/iPad: login and registration redirect without popup.
- Existing Android and desktop: popup starts before awaiting persistence; a blocked popup can use same-origin redirect.
- Repeat on the Home Screen web app on a real iPhone; iOS may open a separate browser context or Google may reject an embedded user-agent. If that happens, use email/password inside the installed app while we validate a dedicated external-browser handoff. This change does not implement that handoff and cannot guarantee iOS PWA Google OAuth.
- Verify Greek and English, existing UID, guest-cart merge, checkout return URL and new Google user. Cancel an account selection and confirm retry works. Test notification delivery and admin access.
- If necessary, roll back the variable to qrcode-zxfxi9.firebaseapp.com and deploy a new build. The previous callback remains available.

No custom tokens, OAuth credentials in storage/URLs, new Firestore collections or polling.
