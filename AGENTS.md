# Pi Durable UI

commit-message-default: auto

Install the pinned toolchain from the root with `mise install --locked`.
Use `mise exec --` for `npm ci --ignore-scripts`, `npm test`, and
`bash scripts/check-package.sh`. Run `mise exec -- node self-test.mjs --offline`
in a terminal for demos; connected mode uses real credentials and tools.
Use Node's bundled npm. When changing the Node pin, refresh `mise.lock`
with `mise lock`.
See [RELEASE.md](RELEASE.md) for the release process. For user-visible changes, add an Unreleased changelog
bullet from the user's point of view, with a link to the PR. Do not push a
release tag or publish without approval.
