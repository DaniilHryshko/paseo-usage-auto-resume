# Changelog

All notable user-facing changes to Usage Auto Resume are documented in this file.

## 1.6.0 - 2026-12-27

### Changed

- Changed the model choice to one line in the **Auto Resume** popover; the second pill is gone
- Changed the pill to appear in every recent chat while any model is at its limit, not only when the model of that chat is
- Changed a newly picked model to fill in its time at once, two minutes after its limit resets
- Changed the time field to write the zero and the colon itself (`520` becomes 05:20) and removed the hour and minute grid and the preset times
- Changed a chat to continue on one model: its reservation is off while another model is scheduled

## 1.5.0 - 2026-12-27

First release of the DaniilHryshko fork. It also contains the unreleased changes that the original project had after 1.4.6.

### Added

- Added continuing a chat on another provider or model when the limit of that model resets, from the conversation and from the **Auto Resume** screen
- Added an offer to return to the model a chat left at its limit
- Added one-press times (**At reset**, **In 1h**, **In 2h**, **In 5h**) and an hour and minute grid to the time editor

### Changed

- Changed the time field to accept short forms such as `5`, `520`, `5.20` and `5 20`, and to move the day by itself when the time needs it

## 1.4.6 - 2026-12-21

### Changed

- Changed limits identified by a provider error code to leave the reset unknown when the error states conflicting renewal times, instead of picking one of them (#60)
- Changed the plugin to build against the Paseo 0.22 SDK; Paseo `>=0.16.0` hosts are still supported (#60)

### Fixed

- Fixed a pending reservation being canceled when a Claude background command or task finished after the limit stop and Claude only delivered its notification (#56)
- Fixed agents of the `better-paseo-antigravity` plugin provider never getting a reservation after a usage limit; the provider starts on and has its own switch in settings (#59 by @karbono)
- Fixed a reservation being made on Paseo 0.22 when Claude reports a temporary server limit that is not a usage limit (#60)
- Fixed a Codex usage limit being missed when its wording is not recognized but its error code is `usageLimitExceeded` (#60)
- Fixed the reset time being lost when a limit is identified by an error code and only another limit notice of the same turn states the time (#60)

## 1.4.5 - 2026-12-13

### Changed

- Changed the plugin to build against the Paseo 0.21 SDK; Paseo `>=0.16.0` hosts are still supported (#54)

### Fixed

- Fixed a limit stop missed while the plugin was not running being lost when Paseo 0.21 had closed the agent before the plugin started again; the startup scan now also recovers a closed agent from its saved limit error (#54)
- Fixed the **Auto Resume** screen and the conversation's **Auto Resume** button showing an outdated schedule after Paseo 0.21 reconnected to the same host, until the next change or the two-minute refresh (#54)

## 1.4.4 - 2026-12-08

### Fixed

- Fixed the extra instructions **Save** button in a conversation's **Auto Resume** panel being cut off and unreachable on short windows in Paseo 0.20 (#52)

## 1.4.3 - 2026-12-07

### Changed

- Changed the plugin to build against the Paseo 0.19 SDK; Paseo `>=0.16.0` hosts are still supported (#50)

### Fixed

- Fixed a second continue being sent to a conversation after a Paseo 0.19 daemon crash, when the prompt sent before the crash was recorded only in the conversation's timeline (#50)
- Fixed a conversation that switched provider on Paseo 0.19 getting a reservation from a late limit of the provider it left, or carrying over that provider's reservation, retry count or session (#50)

## 1.4.2 - 2026-11-28

### Added

- Added OpenCode Go usage checks with the OpenCode Console API key, falling back to the `opencode-go` key or `auth.json` only when the Console key is rejected (#46)

### Changed

- Changed Antigravity resumes to follow the limit notice and its bounded 15/30/60-minute retries instead of running `agy -p /usage` before sending (#46)
- Changed the plugin to Paseo's current hook and UI APIs, replacing the ones Paseo 0.18 deprecates (#46)

### Fixed

- Fixed Paseo-managed subagents being resumed on their own after a usage limit; their earlier reservations are canceled as `subagent managed by parent` (#45)
