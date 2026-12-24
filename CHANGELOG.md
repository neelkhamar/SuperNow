# Changelog

This file lists the changes that users will notice. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- The extension is now built in the `dist` folder instead of `.output`, which a Mac hides.
- The palette opens in the middle of the page, and stays there while the results change.
- The first letter typed in the palette answers faster on an instance with thousands of tables.

### Fixed

- "Extend instance timeout to 1 day" no longer says "You need the admin role" whenever the instance refuses. It says whether reading or changing the property was refused and gives ServiceNow's reason. When the change is refused, **Open the property** opens the property's own form.

## [0.4.0] - 2026-12-24

### Added

- Background script editor on `/sys.scripts.do`, with named scripts and a draft for each instance.
- Code search, opened by typing "code search" in the palette.
- Diff editor for comparing two scripts, pasted or loaded by sys_id.
- Run check now tests the code search API, the background script page and the diff editor address.

## [0.3.0] - 2026-12-24

### Added

- Instance switcher in the address bar: type `hh`, a space, then an instance name.
- Tab groups by instance, off by default.
- "Filter this list" and "Copy current query" on list pages, also inside ServiceNow frames.
- XML viewer for record forms, with search, copy and clickable ids.

## [0.2.0] - 2026-12-24

### Added

- The full command palette, with table and page search, table shortcuts, record numbers and quick commands.
- Options page for features, instances, shortcuts, number prefixes and link commands.
- Import and export of the team settings file.
- Welcome page after installing.

### Changed

- Typing in the palette is faster on instances with thousands of tables.

## [0.1.2] - 2026-12-24

### Changed

- The extension is now called SuperNow and has its own icon.

## [0.1.1] - 2026-12-24

### Changed

- Searching for a sys_id is much faster.

## [0.1.0] - 2026-12-24

### Added

- Open a record by its sys_id, from any table.
- Run check, a read-only test of what works on an instance.
