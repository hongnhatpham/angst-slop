# Deployment Setup

Repository-side status: Vercel, Convex, and Clerk production auth are configured. Clerk production uses the owned domain `pattysunfish.cc`; the public app is configured for `https://sorecandy.pattysunfish.cc`.

DNS status: `sorecandy.pattysunfish.cc` is registered in Vercel but still needs the Cloudflare DNS record `A sorecandy.pattysunfish.cc 76.76.21.21` before it resolves. Until that DNS record exists, the old resolving custom hostname `https://unchi.pattysunfish.cc` serves the latest production deployment.

## Required Services

- Convex project with development and production deployments.
- Clerk application with production auth configured.
- Clerk JWT template named `convex` with `aud: "convex"` and standard user claims. The CMS token route can create the standard Convex template once if production Clerk reports it is missing.
- Vercel project connected to the Git repository.
- Custom production domain for Clerk production auth. Clerk production deploy rejects provider domains such as `*.vercel.app`. Current Clerk production domain: `pattysunfish.cc`.

Reference docs:

- Convex + Vercel: https://docs.convex.dev/production/hosting/vercel
- Convex + Clerk: https://docs.convex.dev/auth/clerk
- Clerk + Convex: https://clerk.com/docs/guides/development/integrations/databases/convex
- Vercel env vars: https://vercel.com/docs/environment-variables

## Deployment Status

- Vercel project: `nhat-pham-hongs-projects/angst-slop`.
- Local Vercel link: configured through `.vercel/project.json`, which is intentionally gitignored.
- Build command: source-controlled in `vercel.json` so Vercel deploys Convex before running the Next.js build.
- Convex project: `hong-nhat-pham/angst-slop`.
- Convex deployments: dev and production are provisioned; production schema and functions are deployed.
- Convex env: `CLERK_JWT_ISSUER_DOMAIN` and the author email/user-id allowlist are set.
- Vercel env: production `CONVEX_DEPLOY_KEY`, Clerk production variables, auth redirects, site URL, and the author email/user-id allowlist are set as sensitive variables.
- Admin auth: `/admin` redirects signed-out visitors to Clerk production sign-in and allows only the configured author allowlist. The app-level `/sign-up` route redirects back to sign-in; new author accounts should be created or invited through Clerk before their email/user ID is added to the app and Convex allowlists.
- Convex CMS auth: `/api/admin/convex-token` mints Clerk's `convex` JWT template for the signed-in configured author. If production Clerk reports that the template is missing, the route creates the standard Convex template and retries token minting. Each CMS query/mutation still enforces the configured author ID/email allowlist.
- Empty content fallback: if the configured Convex deployment has no reader-visible stories, public pages render the bundled sample archive so the deployed reader surface remains verifiable. Ongoing/completed stories are reader-visible, and a draft story with a published chapter is treated as ongoing so live published chapters never fall through to samples. Explicitly hidden or archived stories stay private.
- Git integration: connected to GitHub; pushes to `main` create production deployments.

## Environment Checklist

Set these in local `.env.local` and in Vercel Production/Preview as needed:

- `NEXT_PUBLIC_SITE_URL`: public origin, currently `https://sorecandy.pattysunfish.cc`.
- `NEXT_PUBLIC_CONVEX_URL`: Convex deployment URL.
- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`: Clerk publishable key.
- `CLERK_SECRET_KEY`: Clerk secret key.
- `CLERK_JWT_ISSUER_DOMAIN`: Clerk Frontend API URL, currently `https://clerk.pattysunfish.cc` in production.
- `NEXT_PUBLIC_CLERK_SIGN_IN_URL`: `/sign-in`.
- `NEXT_PUBLIC_CLERK_SIGN_UP_URL`: `/sign-up` for Clerk compatibility. The route is intentionally locked and redirects to `/sign-in`.
- `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL`: `/`.
- `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL`: `/`.
- `ANGST_SLOP_AUTHOR_CLERK_USER_ID` or `ANGST_SLOP_AUTHOR_EMAIL`: author allowlist. Set the user ID in production so server-side Clerk checks and Convex JWT checks share the same stable subject. Comma-separated plural forms are also supported: `ANGST_SLOP_AUTHOR_CLERK_USER_IDS`, `ANGST_SLOP_AUTHOR_EMAILS`.
- `CONVEX_DEPLOY_KEY`: Vercel-only deploy key for `npx convex deploy`.

Also set these Convex deployment environment variables in each Convex deployment:

- `CLERK_JWT_ISSUER_DOMAIN`
- `ANGST_SLOP_AUTHOR_CLERK_USER_ID` or `ANGST_SLOP_AUTHOR_EMAIL`

## Clerk

1. Create the Clerk application.
2. Activate Clerk's Convex integration, or let the CMS token route create the standard `convex` JWT template on first author access.
3. Copy the Clerk Frontend API URL into `CLERK_JWT_ISSUER_DOMAIN`.
4. Copy Clerk API keys into `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
5. Configure the production domain and redirect URLs for `/admin`.
6. Keep public sign-up closed. Add future authors through Clerk first, then add their Clerk user ID or primary email to the app and Convex allowlists.
7. Sign in once as the author and record the Clerk user ID, or use the author's primary email for the allowlist.

## Convex

1. Run `npx convex dev` locally after `.env.local` is set. Done for this checkout.
2. Set `CLERK_JWT_ISSUER_DOMAIN` on dev and production deployments. Done.
3. Set `ANGST_SLOP_AUTHOR_CLERK_USER_ID` or `ANGST_SLOP_AUTHOR_EMAIL` on dev and production deployments. Done with email allowlisting for production.
4. Run `npx convex deploy` once production env values are ready. Done for schema/functions.
5. Generate a production deploy key and add it to Vercel as `CONVEX_DEPLOY_KEY`. Done for Vercel Production.

## Vercel

1. Create/import the Vercel project from the Git repository. Current project: `nhat-pham-hongs-projects/angst-slop`.
2. Build Command is defined in `vercel.json`:

```sh
npx convex deploy --cmd-url-env-var-name NEXT_PUBLIC_CONVEX_URL --cmd 'npm run build'
```

3. Add the Vercel env vars from the checklist.
4. Add the production domain.
   - For the `sorecandy.pattysunfish.cc` hostname, set Cloudflare DNS to `A sorecandy.pattysunfish.cc 76.76.21.21`, then verify the domain in Vercel.
5. Deploy production.

## Verification

Before deployment:

```sh
npm run lint
npm run typecheck
npm run test
npm run build
```

After deployment:

- Public homepage loads at `NEXT_PUBLIC_SITE_URL`.
- A public story page and chapter reader load without login.
- `/admin` redirects unauthenticated visitors to Clerk sign-in.
- Signed-in author can open `/admin`.
- Signed-in non-author receives the not-found boundary.
- Draft and scheduled chapters do not appear publicly.

### Agent change-set staged release

1. Deploy the branch as a Vercel Preview. This deploys the Convex schema/functions before the Next.js build.
2. Sign in as the configured author and verify `/admin/change-sets`, proposal import, validation, diff/reader preview, and a realistic multi-chapter draft change set.
3. Confirm signed-out API requests return `401`, signed-in non-authors return `403`, cross-site writes are rejected, and API responses are `no-store`.
4. Keep the production branch unchanged until the author accepts the preview. Do not apply the acceptance change set to important production prose.
5. After acceptance, merge to `main`, wait for the production deploy, and verify the authenticated contract/export/staging flow before applying any production change set.
6. Verify an ordinary apply preserves chapter/story publication status, scheduling timestamps, order, relationships, tags, and warnings.
