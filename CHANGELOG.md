# 📜 Changelog

The notable changes to the Rollcall Filament Database, newest first.

Changes waiting on `develop` are listed under **Unreleased**.

## Unreleased

### Fixed

- **Shop watch**: Atomic Filament's pages now give a hex as "Indicative color reference: #142A71" instead of "HEX COLOR: #142A71", so drafts from them came without `color_hex`. The rule in `watch/shops.json` reads both.
- **Matching**: SpoolmanDB names AzureFilm's ABS Plus "Plus BLACK" and so on under ABS, so since the PLA+ change it no longer matched the Open Filament Database's ABS Plus. A "Plus" in front of a SpoolmanDB color now also counts as part of the material, as Rollcall does (`test/fixtures/spoolmandb-keys.json` holds the cases both share).
- **OCR models**: the weekly check now fails when `git ls-remote` fails instead of treating it as "no branch", gives each download a 120 second limit, and names the folder when a `SHA256SUMS` file is missing.

### Changed

- **Matching**: PLA and PLA+ (and any material with a `+`) are two materials, so a PLA is no longer a duplicate of a PLA+ in the same color. "Plus" counts as `+`, and a filament whose product name says PLA+ is a PLA+ even when its material is PLA, as the Open Filament Database often has it.

### Added

- **Product pages**: `scripts/links.mjs` finds each filament's page in its maker's own shop and writes `dist/links.json`, with a link that opens the exact color where the shop has one. It reads the shops the shop watch reads, and seven more marked `"links": true` in `watch/shops.json`. Names must say exactly the same thing to match, a shop that can't be read keeps its links for 28 days, and `data/links.json` sets or blocks a link by hand. The file is published next to `filaments.json`, and the Product links workflow refreshes it every Monday without a new release.
- **Shop watch**: a weekly check (`scripts/shop-watch.mjs`, run by the Shop watch workflow on Mondays) reads the public product lists of 17 filament shops (Shopify's `products.json` and the WooCommerce Store API, listed in `watch/shops.json`) and compares each with its recorded listing in `watch/seen/`. For each new filament that no catalog has, it writes a draft addition with only the values the shop states, and opens a draft pull request that also lists filaments gone from a shop. A shop's first run only records its listing; a run by hand with `backlog` set to a brand drafts that brand's whole gap. Ten more shops are listed but off, each with a note on why.
- **OCR models**: the site now serves the two models Rollcall uses to read spool labels, in dated folders under `ocr/` (`ocr/2026-12-15/` first) that are never changed or deleted, with a `SHA256SUMS` file each. The models are under CC BY-SA 4.0, not MIT; `NOTICE.md` has the attribution.
- **OCR models**: a weekly check (`scripts/ocr-models.mjs`, run by the OCR models workflow on Mondays) downloads the author's two files and, when either hash differs from the newest folder's, opens a pull request that adds a new dated folder.
- **Repository**: the repository's setup: license and notices (the Open Filament Database and SpoolmanDB), code of conduct, security policy, pull request template, issue chooser, Dependabot, and the Prettier and markdownlint checks (`npm run check`).
