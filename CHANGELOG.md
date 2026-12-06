# Changelog

Notable changes are grouped according to [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-06

### Added

- Get type checking and editor completions when embedding the chat UI in a
  TypeScript app, even when installing with `--omit=optional`.
  ([#6](https://github.com/rwjblue/pi-durable-ui/pull/6))

## [0.1.1] - 2026-12-06

### Added

- Check what changed before upgrading in the GitHub release notes, or in
  `CHANGELOG.md` shipped with the npm package. There are no runtime changes
  or upgrade steps. ([#3](https://github.com/rwjblue/pi-durable-ui/pull/3))

## [0.1.0] - 2026-12-06

### Added

- Embed a terminal chat UI in your Node app while keeping your own conversation
  history, progress updates, and approval handling. ([#1](https://github.com/rwjblue/pi-durable-ui/pull/1))
- Try choosing a model, watching replies stream in, and approving tool requests
  without using your Pi profile or calling a model provider. Run the demo with
  `--offline`. ([#1](https://github.com/rwjblue/pi-durable-ui/pull/1))
- If you're embedding the UI and don't need the demo, install with
  `--omit=optional` to leave out the demo dependencies. ([#1](https://github.com/rwjblue/pi-durable-ui/pull/1))

[unreleased]: https://github.com/rwjblue/pi-durable-ui/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/rwjblue/pi-durable-ui/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/rwjblue/pi-durable-ui/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/rwjblue/pi-durable-ui/tree/v0.1.0
