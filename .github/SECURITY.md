# 🔒 Security policy

## ✅ Supported versions

Only the latest state of the `main` branch is supported, and the data published from it. Fixes aren't made to older copies, so update to the latest before reporting.

## 📮 Reporting a vulnerability

**Please don't open a public issue.** Report it privately instead, through GitHub: on the [Security tab](https://github.com/tronyx/rollcalldb/security), choose **Report a vulnerability**, or go straight to the [form](https://github.com/tronyx/rollcalldb/security/advisories/new). Only you and the maintainer can see the report.

It helps to include:

- what an attacker could do, and what they'd need first;
- how to reproduce it: the workflow, the issue form input or the file involved.

If you can't use the form, [open an issue](https://github.com/tronyx/rollcalldb/issues) asking for a private way to get in touch, with no details of the problem.

## ⏱️ What to expect

This project is maintained by one volunteer in their spare time, so please allow for that:

- You'll get a reply within **7 days** saying whether the report is accepted.
- An accepted report is fixed privately, then published, with an advisory on the [Security tab](https://github.com/tronyx/rollcalldb/security) that credits you, unless you'd rather not be named. The aim is a fix within **90 days** of the report, sooner for something serious, and you'll be kept up to date along the way.
- Please keep it private until the fix is published.

## 🎯 Scope

The Rollcall Filament Database is a set of data files with scripts and workflows that check them. These are in scope:

- **The repository's workflows:** anything that could expose its secrets, or let someone else's code run with its permissions, including through the text of an issue or a pull request.
- **The scripts:** a data file or an issue form entry that makes a script run code, read or write a file outside the repository, or fetch an address it shouldn't.
- **The published data:** anything that could make an app that reads it run code or misbehave in a way a plain data file shouldn't.

Out of scope:

- vulnerabilities in Node.js, GitHub or the packages themselves; please report those to their own projects;
- wrong or missing filament data, which is a bug (use the issue forms), not a vulnerability.
