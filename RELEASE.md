# Release Pi Durable UI

Only release with maintainer approval. This repo's workflow only **stages**
tarballs; they cannot be installed until a maintainer approves them on npm
with 2FA. Durable UI releases independently of Pi Projects.

1. Use Node 24 (at least 24.15) and npm 12.2.3. For a version bump, run
   `npm version X.Y.Z --no-git-tag-version` and commit both manifests
   (`package.json` and `package-lock.json`). Run `npm ci --ignore-scripts`,
   `npm test` and `bash scripts/check-package.sh`; try the offline demo.
2. Merge via PR. Protect `main` and configure the GitHub `npm-release`
   environment to allow only `main` and require a maintainer reviewer. After
   approval, tag the release commit on `main` as `vX.Y.Z` and push the tag.
   Dispatch **npm release** from **main** while its tip is that tagged commit.
   Enter the tag and use `mode: validate` to run checks and inspect the
   uploaded tarball without npm credentials or staging.
3. For an existing npm package, configure [Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)
   for `rwjblue/pi-durable-ui`, workflow `release.yml`, environment
   `npm-release`. Allow staging only, not direct publishing or dist-tag
   management. With separate approval, dispatch as above with `mode: stage`
   and leave `bootstrap` off. Approve the GitHub environment deployment.
4. In an interactive npm CLI session, review the package, version, and staged
   ID with `npm stage list @rwjblue/pi-durable-ui` and `npm stage view <stage-id>`.
   Verify the staged tarball against the workflow artifact before running
   `npm stage approve <stage-id>` with 2FA.
5. Check the exact version's [provenance](https://docs.npmjs.com/generating-provenance-statements/)
   on npm: the source commit and workflow must match this release. From a
   clean scratch project, install that exact version from the public registry,
   run `npm audit signatures`, and try the documented offline demo. Local
   tarball checks cannot prove registry provenance.

## First release

Check `npm view @rwjblue/pi-durable-ui version --registry=https://registry.npmjs.org`.
If the name does not yet exist, npm cannot configure an OIDC publisher for it.
After separate approval, create a short-lived granular npm token with the
narrowest write scope that permits creation under `@rwjblue`, **without** 2FA
bypass. Store it only as `NPM_BOOTSTRAP_TOKEN` in the protected GitHub
`npm-release` environment. Use the same workflow with `mode: stage` and
`bootstrap: true`; it explicitly requests public access and provenance.
Review and approve on npm with 2FA as above. Revoke the token, delete the
temporary secret, and configure stage-only OIDC for future releases.
