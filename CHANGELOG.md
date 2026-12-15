# 📜 Changelog

The notable changes to the Rollcall Filament Database, newest first.

Changes waiting on `develop` are listed under **Unreleased**.

## Unreleased

### Fixed

- **Matching**: SpoolmanDB names AzureFilm's ABS Plus "Plus BLACK" and so on under ABS, so since the PLA+ change it no longer matched the Open Filament Database's ABS Plus. A "Plus" in front of a SpoolmanDB color now also counts as part of the material, as Rollcall does (`test/fixtures/spoolmandb-keys.json` holds the cases both share).
- **OCR models**: the weekly check now fails when `git ls-remote` fails instead of treating it as "no branch", gives each download a 120 second limit, and names the folder when a `SHA256SUMS` file is missing.

### Changed

- **Matching**: PLA and PLA+ (and any material with a `+`) are two materials, so a PLA is no longer a duplicate of a PLA+ in the same color. "Plus" counts as `+`, and a filament whose product name says PLA+ is a PLA+ even when its material is PLA, as the Open Filament Database often has it.

### Added

- **OCR models**: the site now serves the two models Rollcall uses to read spool labels, in dated folders under `ocr/` (`ocr/2026-12-15/` first) that are never changed or deleted, with a `SHA256SUMS` file each. The models are under CC BY-SA 4.0, not MIT; `NOTICE.md` has the attribution.
- **OCR models**: a weekly check (`scripts/ocr-models.mjs`, run by the OCR models workflow on Mondays) downloads the author's two files and, when either hash differs from the newest folder's, opens a pull request that adds a new dated folder.
- **Repository**: the repository's setup: license and notices (the Open Filament Database and SpoolmanDB), code of conduct, security policy, pull request template, issue chooser, Dependabot, and the Prettier and markdownlint checks (`npm run check`).
