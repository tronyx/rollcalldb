# 🧵 Rollcall Filament Database

A community filament database for [Rollcall](https://github.com/tronyx/rollcall), the self-hosted inventory for your 3D-printing filament.

Rollcall's catalog comes from the [Open Filament Database](https://github.com/OpenFilamentCollective/open-filament-database) (OFD) and [SpoolmanDB](https://github.com/Donkie/SpoolmanDB). This repository holds what they're missing:

- **Additions**: filaments that neither of them has.
- **Corrections**: fixes to wrong values in one of their filaments, such as a nozzle temperature or an empty spool weight.

Each addition and correction is one small JSON file under `data/`. GitHub checks every file before a person reviews and merges it.

## 🔗 How Rollcall uses it

Rollcall reads this database as a third catalog source, after OFD and SpoolmanDB:

1. Corrections change the filament they name.
2. Additions show up in search as their own entries.
3. If OFD or SpoolmanDB later adds the same filament, theirs wins, and the addition only fills in values they don't have.

Changes are merged into `develop` and published when `develop` is merged into `main`. Rollcall refreshes its catalog every day, so a change reaches Rollcall users within a day of being published.

## 📦 The published file

Every merge to `main` rebuilds the database into one file:

<https://tronyx.github.io/rollcalldb/filaments.json>

The same file is attached to each [release](https://github.com/tronyx/rollcalldb/releases). The release's tag is the file's version, such as `2026.12.14.14`.

A second file, [`links.json`](https://tronyx.github.io/rollcalldb/links.json), holds each filament's page in its maker's own shop, and the link to its color where the shop has one. It's refreshed every Monday.

## 🤝 Contributing

The quickest way is the **Share this filament** or **Suggest a correction** button in Rollcall. You can also fill in an issue form here, or open a pull request. The [contributing guide](.github/CONTRIBUTING.md) explains each way.

Don't open an issue to report a security vulnerability, because issues are public. Use the procedure in the [security policy](.github/SECURITY.md) instead. Everyone taking part follows the [code of conduct](.github/CODE_OF_CONDUCT.md).

## 📄 License and credits

[MIT](LICENSE.md).

The Rollcall Filament Database builds on the Open Filament Database (SimplyPrint ApS and the Open Filament Database contributors) and SpoolmanDB (Donkie), both under the MIT license. Their notices are in [NOTICE.md](NOTICE.md).
