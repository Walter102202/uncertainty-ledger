# Uncertainty Ledger

A Jira app for the US R&D tax credit, built on Atlassian Forge for Codegeist 2026.

[![Tests](https://github.com/Walter102202/uncertainty-ledger/actions/workflows/test.yml/badge.svg)](https://github.com/Walter102202/uncertainty-ledger/actions/workflows/test.yml)

**Demo video (4:25):** [youtu.be/csCTVGyqG3o](https://youtu.be/csCTVGyqG3o)

![Uncertainty Ledger in one picture: an engineer's comment "tried a few things", the app's question in the ticket, a pull request linked through Teamwork Graph, the engineer's answer and the result Proof on file, each entry with its SHA-256 hash](docs/images/overview.jpg)

## The problem

**The US R&D tax credit cost an estimated [$36.06 billion](https://home.treasury.gov/system/files/131/Tax-Expenditures-FY2027.pdf) in fiscal 2025, and when the proof behind a claim is rebuilt from memory years later, it can fail in court.**

To claim the credit, a company has to show what was tried, who did it and how long it took. For example, an engineer solves a hard problem and leaves a note in the ticket: `tried a few things`. Months or years later, finance wants to claim the credit, and an advisor interviews the team to estimate the rest. By then the engineer doesn't remember, or has left. Courts don't require any particular format, and they accept estimates with a credible basis. They reject estimates that are arbitrary, that contradict each other, or that can't be tied to the technical problem.

| Source | What it shows |
|---|---|
| **Intermountain Electronics**, US Tax Court, November 2026 ([T.C. Memo. 2026-118](https://dawson.ustaxcourt.gov/case-detail/11019-19), pp. 12, 47-48) | A real case: the company had claimed $5.66 million in research credits for 2012 to 2015, and the final amount is not yet set. In two projects the court found technical uncertainty and still did not accept the spending: "They did not track their hours but estimated them after the fact." |
| **George**, US Tax Court, February 2026 ([T.C. Memo. 2026-10](https://kpmg.com/kpmg-us/content/dam/kpmg/taxnewsflash/pdf/2026/02/tc-memo-2026-10.pdf), pp. 35, 86) | The credit study was written years after the 2012-2014 trials. It held up where records from the time and testimony backed it, and not where it stood alone: "some good eggs supported by contemporaneous records and some rotten eggs that petitioners could not substantiate." |
| **IRS**, Instructions for Form 6765 ([rev. 12/2025](https://www.irs.gov/instructions/i6765)) | Why now: for tax years beginning after 2025, Section G is required, with limited exceptions. It asks for research spending by business component, covering at least 80% of qualified research expenses, in up to 50 components. It asks for amounts, not for proof. Proof matters when the IRS examines the claim. |

The firmest basis is what was written down while the work happened.

## The solution

**Uncertainty Ledger asks for that proof in the Jira ticket, while the work happens, and keeps the answer with its date.**

When an engineer comments on a ticket or moves it, the app reads the whole epic. If proof is missing, it asks that engineer in the ticket, the same day. At year end, finance gets a draft of the Section G table.

| The problem | What Uncertainty Ledger does |
|---|---|
| The ticket says `tried a few things`. It doesn't say what was uncertain, what was tried or how long it took. | Checks the epic against the credit's four tests, each backed by an exact quote with its ticket and date. Where proof is missing, it asks up to three specific questions in the ticket, quoting the engineer's own words. |
| The answer comes months or years later, from memory. | Asks the same day. The answer is the engineer's own Jira comment. The app copies it to a ledger where rows are only added, chained with SHA-256 hashes, so a later change shows. |
| A vague answer doesn't fix it. | Evaluates the epic again. `we tried several approaches and picked the best one` stays in `Needs an answer`, with what is still missing. |
| Part of the trail lives in code, not in Jira. | Reads the pull requests and deployments linked to the ticket through Teamwork Graph, keeps them in the ledger and uses them to ask a sharper question. A link is a hint, never proof. |
| Not everything labeled R&D is research. | An epic labeled `R&D` whose comments describe routine work gets `Routine: not claimed`, with the quote that shows it. |
| Finance has to report spending by business component. | Drafts the Section G table: one row per epic, wages from the hours logged in Jira times the rates finance enters, sorted by amount, with the running total and the 80% line. Every amount opens its tickets. Finance freezes the year and exports a CSV. |
| Finance and tech leads don't read every ticket. | A Rovo agent answers "What would the IRS ask about this work?" for any ticket or epic, from the ledger. |

![The app's question in a Jira ticket, quoting the engineer's words "tried a few things, the obvious ones didn't help much", next to the Uncertainty Ledger block marked Needs an answer](docs/images/question-in-the-ticket.jpg)

![The Uncertainty Ledger block marked Proof on file and saved to the ledger, with an exact quote, ticket and date for each of the four IRS tests](docs/images/proof-on-file.jpg)

![The Section G tab: one row per business component with wages in columns 50 to 53, the cumulative share crossing 80%, the epics not claimed, and the Freeze and Export CSV buttons](docs/images/section-g.jpg)

**What it doesn't do.** It never writes the engineer's answer: it asks and quotes. It doesn't decide whether work qualifies under the law: the tech lead confirms each component and the advisor reviews. It doesn't file the claim or compute the credit, and it ships with US rules only. The hash chain makes later changes visible, not impossible.

## How it works

```mermaid
flowchart LR
  A[Comment or status change<br/>in a Jira ticket] --> B[Forge trigger<br/>and async queue]
  B --> C[Forge LLM reads<br/>the whole epic]
  C --> D[Code checks every quote<br/>word for word]
  D -->|Needs an answer| E[Question in the ticket]
  E --> F[Engineer's answer<br/>as a Jira comment]
  F --> B
  D -->|Proof on file or Routine| G[(Ledger in Forge SQL<br/>hash chain)]
  F --> G
  T[Teamwork Graph:<br/>linked pull requests] --> G
  G --> H[Section G draft<br/>for finance]
  G --> R[Rovo agent]
```

- **Runs on Atlassian.** Eligible for the program: no data leaves Atlassian and there are no outside calls.
- **The model only reads and quotes.** Forge LLM returns a structured verdict through a forced function call. A quote counts only if code finds it word for word in the ticket it names. Without verified quotes, `Proof on file` drops to `Needs an answer`.
- **Every prompt or model change is tested first.** It runs against 10 frozen cases and ships only at 10 of 10 with no false alarm.
- **Arithmetic is plain code, never the model:** summing hours, multiplying by rates, sorting, the 80% line and freezing the year.
- **Built with** Forge UI Kit (a block in the ticket, a global page and an admin page), Jira triggers, Forge async events, Forge SQL, the Teamwork Graph API (as the user) and a Rovo agent with two read-only actions. 1,415 automated tests (Vitest).

How the code is organized, and why: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Try it

The install link and step-by-step testing instructions are in the Codegeist 2026 submission. One click loads sample data from a fictional company, Parcelwise. From there, the shortest path to `Proof on file` takes about 2 minutes.

## Code

The Forge app is in [`app/`](app/), under the [MIT license](LICENSE).

| Folder | What it holds |
|---|---|
| `app/src/core` | The rules, with no Forge code: the prompt and the quote checks, the ledger and its hash chain, the questions, the Section G arithmetic and the sample data |
| `app/src/app` | What the app does: evaluate an epic, publish questions, save answers, confirm components, freeze the year, load the sample |
| `app/src/adapters` | Jira, Forge LLM, Forge SQL and Teamwork Graph |
| `app/src/entry` | The functions the manifest names: Jira triggers, the queue, the screens' resolvers and the Rovo actions |
| `app/src/frontend` | The ticket block, the global page and the admin page (UI Kit), and the CSV download (Custom UI) |
| `app/src/regression` | The 10 frozen cases and the adversarial cases that every prompt change has to pass |
| `app/test` | The tests (Vitest) |

Run the tests with Node 22 or 24:

```
cd app
npm ci
npm run typecheck
npm test
```

1,415 tests run with no setup. Another 112 run against MySQL 8 when a local test database is up; the command is at the top of `app/test/adapters/forgeStore.mysql.test.ts`. [GitHub Actions](https://github.com/Walter102202/uncertainty-ledger/actions/workflows/test.yml) runs the typecheck and all 1,527 tests on every push, with MySQL 8 as a service.

To deploy your own copy, install the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and run `forge register` in `app/` to get your own app ID, then `forge deploy` and `forge install`.

## Privacy, terms and support

- [Privacy policy](PRIVACY.md)
- [Terms of use](TERMS.md)
- Questions and problems: [open an issue](https://github.com/Walter102202/uncertainty-ledger/issues). Issues are public, so please leave out personal or company data.

Parcelwise, the company in the sample data, is made up.
