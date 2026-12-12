# Uncertainty Ledger

A Jira app for the US R&D tax credit, built on Atlassian Forge for Codegeist 2026.

## The problem

R&D tax credit proof is usually rebuilt months or years after the work, from interviews and estimates. That depends on memory, and memory fails. The firmest basis is what was written while the work happened.

## What the app does

- Reads the Jira tickets of an epic while the team works.
- When a comment is vague, like "tried a few things", it asks the engineer in the same ticket, the same day, quoting what they wrote.
- Keeps each answer with its date and author in a ledger. Entries are only added, and any later change shows when you verify the chain.
- Drafts the IRS Form 6765 Section G table for finance, from the hours logged in Jira and the rates finance enters.

The app asks and quotes. It never writes the engineer's answer, and it never decides whether work qualifies under the law.

## Where it runs

Uncertainty Ledger is a Forge app. It runs on Atlassian's platform, keeps its data in Forge-hosted storage and uses Atlassian-hosted AI models (Forge LLMs).

## Privacy, terms and support

- [Privacy policy](PRIVACY.md)
- [Terms of use](TERMS.md)
- Questions and problems: [open an issue](https://github.com/Walter102202/uncertainty-ledger/issues). Issues are public, so please leave out personal or company data.

Parcelwise, the company in the sample data, is made up.
