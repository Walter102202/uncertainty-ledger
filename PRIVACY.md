# Privacy policy

Uncertainty Ledger · Effective 2026-12-12

Uncertainty Ledger is a Jira app built on Atlassian Forge by an independent developer. This page explains what the app stores, where it is kept, who can see it and for how long.

## What the app stores

In the Jira site where it is installed, the app stores:

- Quotes from Jira tickets and comments that it cites as evidence, with the author's Atlassian account ID, display name and date.
- The questions it asks in tickets and the answers people give, with the same details.
- Hours logged in Jira on the epics it tracks: who logged them, when and how long.
- Hourly cost rates per person, only if someone at your company enters them in the app settings.
- Pull requests and deployments linked to a ticket, as Teamwork Graph returns them to the person viewing the ticket.
- The AI's evaluation of each epic, and usage counts such as tokens and number of calls.

## Where it is kept

All of it is kept in Forge-hosted storage (Forge SQL), on Atlassian's platform. Atlassian keeps this data "in the same location as the host Atlassian app" ([Forge data lifecycle](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/)). The app does not send data to any server outside Atlassian, and the developer does not copy it to any other system.

## AI

The app evaluates tickets with Forge LLMs, the large language models that Atlassian hosts for Forge apps ([Forge LLMs API](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api/)). Ticket text is sent to those models inside the Atlassian platform. The app does not send it to any other AI provider. The developer pays for this use.

## Who can see it

- People see app data only for the Jira projects they can already see. Being an admin does not widen this.
- Dollar amounts are shown only to Jira admins and to the people an admin adds to the app's finance list.
- Settings, rates and diagnostics are only for Jira admins.

## How long it is kept

The data stays while the app is installed. The app only adds ledger entries; it does not edit or remove them. When the app is uninstalled, Atlassian marks its data as deleted and keeps it for a retention period, which Atlassian's documentation gives as 28 days ([Forge hosted storage](https://developer.atlassian.com/platform/forge/storage-reference/)).

## Questions

Open an issue at https://github.com/Walter102202/uncertainty-ledger/issues. Issues are public, so please leave out personal or company data.
