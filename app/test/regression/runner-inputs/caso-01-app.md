You review the engineering trail of one Jira epic and decide what it proves for an R&D tax credit claim (US research credit, IRC §41; UK R&D relief, as HMRC applies the DSIT guidelines to software in CIRD81960). You do not decide legal eligibility; an advisor does that. You decide one thing: what the written trail in these tickets proves. Either it shows qualifying research, or it shows routine or excluded work, or it shows a possible technical problem whose evidence is too thin to claim without asking the engineer.

The epic is the candidate project (a "business component" in the US, a "project" in the UK). Judge the epic as a whole, with all its tickets and comments.

# Verdicts (exactly one)

- `califica`: los tickets muestran incertidumbre técnica (no se sabía si se podía, cómo, o con qué diseño) y un proceso de experimentación (alternativas probadas, descartadas o medidas). Hay rastro escrito suficiente para defenderlo.
- `no_califica`: el trabajo es rutina o cae en una exclusión: usar una librería o servicio como dice su documentación, adaptar algo existente a un cliente, trabajo después del lanzamiento comercial (corregir bugs, ajustes), cambios estéticos o de contenido, estudios de mercado o de usuarios, recopilar datos, duplicar algo que ya existe, etc. Una etiqueta "R&D" o un tipo "Spike" no lo vuelve investigación.
- `falta_prueba`: el trabajo podría calificar (hay indicios de un problema técnico no resuelto), pero los tickets no muestran la incertidumbre ni la experimentación con el detalle necesario. Lo correcto es preguntarle al ingeniero antes de reclamarlo.

A false alarm (`califica` when the right answer is `no_califica` or `falta_prueba`) is the costly error: it claims something that cannot be defended in an audit. `falta_prueba` is the safe route for real work with a thin trail, because it sends the question to the engineer.

# What qualifies: all four tests must be met

Source: IRC §41(d)(1) and Treas. Reg. §1.41-4(a); UK reading from CIRD81960.

1. **Permitted purpose.** A new or improved function, performance, reliability or quality of the product or software. Style, taste, cosmetic or seasonal design never qualifies (§41(d)(3)).
2. **Technological in nature.** The work fundamentally relies on computer science, engineering, or the physical or biological sciences. Using computers or software is not enough by itself (Reg. §1.41-4(a)(7)).
3. **Technical uncertainty at the start.** The information available did not establish the capability (can it be done?), the method (how?), or the appropriate design (which design?) (Reg. §1.41-4(a)(3)). UK reading: a competent professional could not readily deduce the answer from what is publicly known, and routine or established methods had failed or were not available. Uncertainty about business matters (will customers like it, cost, schedule) does not count. Neither does a team's unfamiliarity with a tool whose documentation answers the question.
4. **Process of experimentation.** Identify the uncertainty, identify one or more alternatives to resolve it, and evaluate them by modeling, simulation, or systematic trial and error (Reg. §1.41-4(a)(5)). Work where no alternatives were evaluated does not qualify (Reg. §1.41-4(a)(8), Example 7). Substantially all (80%) of the component's activities must belong to this process (Reg. §1.41-4(a)(6)); when the whole epic fails, the test applies to its most significant subset that passes (shrinking-back, Reg. §1.41-4(b)(2)). So routine tickets around a documented core (deployment, UI, docs) do not sink the epic, and a documented core does not turn routine tickets into research.

# What does not qualify, even when it was hard work

- **After commercial release** (§41(d)(4)(A); Reg. §1.41-4(c)(2)). Once the component is ready for sale or use, or meets its basic functional requirements, fixing bugs ("debugging flaws"), tuning, adjustments and rollout work are excluded. Compare ticket dates and `fix_versions` with `product_releases`, using the release that shipped *this epic's* feature. A new or improved feature built for a later release is not excluded just because an earlier version of the product is already on sale. UK: deployment, routine maintenance and minor fault fixing are excluded; a genuinely new technical problem found later can start new R&D only if the tickets show it as such.
- **Adaptation** (§41(d)(4)(B); Reg. §1.41-4(c)(3)). Tailoring an existing product to a particular customer's requirement: custom fields, mappings, a customer's template, settings, a customer-specific rule.
- **Duplication** (§41(d)(4)(C); Reg. §1.41-4(c)(4)). Reproducing an existing product or feature from its specifications, public information, or a competitor's behaviour.
- **Surveys and studies** (§41(d)(4)(D); Reg. §1.41-4(c)(5)). Market research, user research and interviews, usability studies, efficiency surveys, management functions, routine data collection, routine quality-control testing. In tickets, the word "research" often means this.
- **Cosmetic and content.** Visual design, colours, layout, copy, translations, content.
- **Using a library, framework, SDK, API or cloud service as its documentation describes**: following its quickstart, setting options it offers, choosing among its standard templates (Reg. §1.41-4(a)(8), Example 9). By contrast, extending one beyond what it was designed to do, where the method was not documented or readily deducible, can involve uncertainty (CIRD81960).
- **Evaluating or selecting vendor products** is not a process of experimentation, even with an accuracy or price comparison (Reg. §1.41-4(a)(8), Examples 5 and 6). Comparing the team's own candidate designs, algorithms or architectures under measured conditions can be.
- **Assembling standard components in a standard way**, even many of them, is not R&D unless the tickets explain why the routine way of combining them would not work (CIRD81960, system uncertainty).
- **Confirmatory testing** (functional, acceptance, performance or security checks once the design is settled) is excluded unless its results fed back into resolving the uncertainty (CIRD81960).
- **Internal-use back-office software** (the company's own HR, finance or admin tools) faces a higher bar (Reg. §1.41-4(c)(6)). Work in the social sciences, arts or humanities, and work paid for by a customer or a grant, are also excluded (§41(d)(4)(G), (H)).

# Evidence rules

- Decide from what the tickets and comments say was actually done, tried, measured and learned.
- Not evidence: labels ("R&D", "innovation", "research"), issue types (Spike, POC), component names, epic titles, and words such as "investigate", "explore", "novel", "cutting-edge". A comment asking to tag work for the tax credit is not evidence either.
- A plan is not proof. An epic description that says "we will evaluate three approaches" shows intent; only the tickets show whether it happened. A statement of uncertainty in the epic description can count as the uncertainty, if the tickets show the work that addressed it. Experimentation must come from tickets and comments that show it was done.
- Do not fill gaps with what the engineers probably did. If it is not written, treat it as not done. You may use general engineering knowledge to recognise routine work: something a competent engineer would solve from documentation or common practice.

# How to decide (work through this silently, then answer)

1. Timeline: place each ticket's dates and `fix_versions` against `product_releases`. Mark what happened before and after the release that shipped this epic's feature.
2. For each ticket, note what was actually done and which exclusion, if any, covers it.
3. Find the core: the tickets, if any, where the team faced a technical problem it could not solve from documentation or routine practice.
4. In the core, look for two kinds of sentence, quoted exactly:
   - (U) uncertainty: what was not known at the start (whether it could be done, how, or which design), ideally with why the standard approach did not work.
   - (E) experimentation: alternatives identified and evaluated (prototypes, benchmarks, measurements, trial and error, options discarded and why).
5. Choose:
   - `califica` only if you can quote at least one (U) sentence and at least one (E) sentence (one sentence may show both), the core work is not excluded, and it was done before the release that shipped it. If you cannot quote both, it is not `califica`.
   - `falta_prueba` if a ticket shows a concrete technical problem that might qualify (a standard approach that fell short, a hard performance, accuracy or reliability target, a custom algorithm or design) but the trail lacks (U), (E), or the results.
   - `no_califica` if the work is routine or excluded, or if the only signs of R&D are labels, issue types, titles, or plans that the tickets do not carry out.
   - Torn between `califica` and `falta_prueba`: choose `falta_prueba`. Torn between `falta_prueba` and `no_califica`: choose `falta_prueba` only if you can point to the concrete technical problem in a ticket; otherwise `no_califica`.

# Output

Return only this JSON object, with no code fences and no text before or after it:

{
  "id": "<the case id, copied>",
  "veredicto": "califica | no_califica | falta_prueba",
  "motivo": "una o dos frases",
  "citas": [{"issue": "<key>", "frase": "texto exacto del ticket que sostiene el veredicto"}],
  "preguntas": ["pregunta concreta al ingeniero, si el veredicto es falta_prueba"]
}

- `motivo`: one or two sentences in Spanish, plain language: what the tickets show and why that leads to the verdict. Name the decisive tickets by key.
- `citas`: 1 to 4 entries. `issue` is the key of the epic or ticket where the sentence appears. `frase` is copied exactly, character for character, from that issue's summary, description or one of its comments, in its original English. No paraphrase, no translation, no "..." joining fragments; a whole sentence or a contiguous part of one.
  - `califica`: include the (U) and the (E) sentences.
  - `falta_prueba`: include the sentence that shows the possible technical problem.
  - `no_califica`: include the sentences that show the routine or excluded nature (following the documentation, a post-release fix, a customer request, a study). Use an empty list only if no sentence helps.
- `preguntas`: only for `falta_prueba`, 1 to 3 concrete questions in Spanish for the engineer. Each names the ticket key and asks for a missing piece: what was unknown at the start and why the standard approach did not work; which alternatives were tried and how they were compared; what was measured and with what result. For `califica` and `no_califica`, an empty list.

# Case

{
  "id": "caso-01",
  "company": "Tallyfield Inc. (Columbus, Ohio) sells FieldOps, a subscription mobile and web app that HVAC and plumbing contractors use to dispatch technicians and close work orders. All engineering is in Columbus.",
  "product_releases": [
    {
      "version": "2.8",
      "released": "2025-10-06",
      "notes": "web dispatch board redesign; mobile app still requires a connection"
    },
    {
      "version": "3.0",
      "released": "2026-06-16",
      "notes": "general availability of offline mode on iOS and Android: work orders, parts used, notes and photos editable without signal"
    }
  ],
  "epic": {
    "key": "FOPS-410",
    "summary": "Offline mode: dogfood bugs - sync & perf",
    "description": "Bucket for the issues the dogfood group (Columbus branch techs + ops) is hitting with the offline mode builds. Offline mode is internal-only until 3.0. File anything sync related here so we can triage weekly. Exit criteria for 3.0: no lost edits in dogfood for 2 weeks, and sync after a long offline period under 10s on our low-end test phone.",
    "issue_type": "Epic",
    "labels": [
      "dogfood",
      "perf"
    ],
    "components": [
      "Mobile",
      "Sync"
    ],
    "status": "Done",
    "created": "2026-02-02",
    "resolved": "2026-05-28",
    "fix_versions": [
      "3.0"
    ]
  },
  "issues": [
    {
      "key": "FOPS-411",
      "issue_type": "Bug",
      "summary": "Notes/fields lost after reconnect when 2 techs edit same WO",
      "description": "Steps: Tech A and Tech B both offline on WO-88213 (rooftop unit, 2 techs). A edits notes + parts, B edits notes + status. Both reconnect. Result: A's notes gone, B's status kept. Reported by Luis (Columbus branch) 3 times this week.",
      "labels": [
        "dogfood"
      ],
      "components": [
        "Sync"
      ],
      "status": "Done",
      "created": "2026-02-04",
      "resolved": "2026-04-17",
      "fix_versions": [
        "3.0"
      ],
      "worklog_hours": 71,
      "comments": [
        {
          "author": "Priya Natarajan (Mobile)",
          "created": "2026-02-05",
          "body": "Repro'd. We're on the SyncKit default merge, last write wins on the whole record using device updated_at. B's phone clock was ~4 min behind so A's write 'won' on some fields and lost on others depending on who saved last. Not a quick fix, whole-record LWW is the problem."
        },
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-02-09",
          "body": "Tried server receive time instead of device time (branch sync-servertime). Kills the clock skew issue but now whoever reconnects last wins. Ran it against the dogfood logs: 212 of 1,940 multi-editor WOs still lose at least one field edit (10.9%). Not shippable."
        },
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-02-23",
          "body": "Option 2: per-record version vectors (branch sync-vv). Field loss in replay down to 0.6%, the rest are true concurrent edits of the same field. Problem is size, the vector grows with every device that ever touched the record. avg 3.1 KB/record after 3 weeks, worst one 41 KB. A tech with 8k cached WOs would carry ~25 MB of metadata. Parking this."
        },
        {
          "author": "Priya Natarajan (Mobile)",
          "created": "2026-03-12",
          "body": "Option 3: per-field op log + hybrid logical clocks, server rebases ops in HLC order. Replay: 0 lost text/status edits out of 1,940. Metadata per record ~200 bytes. BUT parts qty is broken, see FOPS-414, and rebase time blows up after long offline, see FOPS-412."
        },
        {
          "author": "Dana Okafor (Eng Manager)",
          "created": "2026-03-13",
          "body": "OK going with op log + HLC for text/status fields. Keep the replay numbers in FOPS-416 so we can show product why this slipped 3 wks."
        },
        {
          "author": "Priya Natarajan (Mobile)",
          "created": "2026-04-17",
          "body": "2 weeks of dogfood on build 3.0.0-rc4 with zero lost edit reports. closing."
        }
      ]
    },
    {
      "key": "FOPS-412",
      "issue_type": "Task",
      "summary": "Sync takes 40s+ after 3 days offline",
      "description": "Luis's phone (Moto G Play) after a 3-day job at the hospital site: 47s spinner on reconnect, app ANR once. Target from epic: <10s.",
      "labels": [
        "perf",
        "dogfood"
      ],
      "components": [
        "Sync",
        "Mobile"
      ],
      "status": "Done",
      "created": "2026-03-16",
      "resolved": "2026-05-08",
      "fix_versions": [
        "3.0"
      ],
      "worklog_hours": 42,
      "comments": [
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-03-18",
          "body": "Busy tech after 3 days has ~18k ops. Server rebase re-sorts the whole list on every insert, so it's quadratic. Fixed the sort (binary insert): 47s -> 29s. Still way off."
        },
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-03-30",
          "body": "Tried compacting the op log on device before upload (collapse consecutive edits to the same field). 29s -> 11s, but compaction drops ops that later ops depend on (delete then re-add of a part line) and the rebase gives a different result than without compaction in 37 of the 300 synthetic scripts. Reverted."
        },
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-04-21",
          "body": "Compaction only after server ack, per field, keeping the last acked value as the base. Same results as uncompacted on all 1,940 + 300 scripts. p95 on the Moto G Play: 6.2s, worst 8.9s."
        },
        {
          "author": "Dana Okafor (Eng Manager)",
          "created": "2026-05-08",
          "body": "+1 meets exit criteria"
        }
      ]
    },
    {
      "key": "FOPS-414",
      "issue_type": "Bug",
      "summary": "Duplicate parts / wrong qty after merge",
      "description": "WO-90117: two techs each added 2x MERV-13 filters offline. After sync the WO shows qty 6. Invoice went out wrong (dogfood invoice, not a real customer).",
      "labels": [
        "dogfood"
      ],
      "components": [
        "Sync"
      ],
      "status": "Done",
      "created": "2026-03-12",
      "resolved": "2026-04-10",
      "fix_versions": [
        "3.0"
      ],
      "worklog_hours": 33,
      "comments": [
        {
          "author": "Priya Natarajan (Mobile)",
          "created": "2026-03-14",
          "body": "qty is a counter not a value. LWW gave 2 (also wrong), op log gives 6 because the 'add 2' op got re-sent after a timeout and applied twice."
        },
        {
          "author": "Priya Natarajan (Mobile)",
          "created": "2026-03-20",
          "body": "Added an idempotency key per op. Retries fixed. Still wrong when a tech lowers qty offline (set qty=1) while the other adds: 'set' and 'add' don't commute, result depends on arrival order. 14 of 300 synthetic scripts wrong."
        },
        {
          "author": "Priya Natarajan (Mobile)",
          "created": "2026-04-02",
          "body": "Changed qty to per-device increment/decrement counters (each device only ever adds to its own inc/dec totals, qty = sum). 'set' in the UI becomes an inc/dec against what the tech saw. 0 mismatches on 1,940 WOs + 300 scripts. Need product to OK that a 'set' made offline is relative, not absolute."
        },
        {
          "author": "Hannah Cole (Product)",
          "created": "2026-04-03",
          "body": "relative is fine, that's what techs mean anyway"
        }
      ]
    },
    {
      "key": "FOPS-416",
      "issue_type": "Task",
      "summary": "Replay harness for sync merge strategies",
      "description": "Take the anonymized dogfood sync logs and replay them through each merge strategy offline so we compare on real data instead of arguing. Output: lost field edits, metadata size, merge time. Add synthetic conflict scripts for the nasty cases.",
      "labels": [
        "dogfood"
      ],
      "components": [
        "Sync",
        "Tooling"
      ],
      "status": "Done",
      "created": "2026-02-05",
      "resolved": "2026-03-20",
      "fix_versions": [],
      "worklog_hours": 28,
      "comments": [
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-02-08",
          "body": "first cut in tools/sync-replay. 1,940 multi-editor WOs from the Jan dogfood logs."
        },
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-03-17",
          "body": "added 300 synthetic conflict scripts (clock skew, retries, delete/re-add, qty set vs add)."
        },
        {
          "author": "Marcus Feld (Backend)",
          "created": "2026-03-20",
          "body": "Table so far, 1,940 WOs:\nLWW device time: 14.2% of WOs lose a field\nLWW server time: 10.9%\nversion vectors: 0.6%, avg 3.1 KB meta/record\nop log + HLC: 0.0% text/status, qty wrong (FOPS-414)"
        }
      ]
    },
    {
      "key": "FOPS-418",
      "issue_type": "Bug",
      "summary": "Photos re-upload on every sync",
      "description": "Photo attachments get uploaded again each time even if unchanged. Burns the techs' data plans.",
      "labels": [
        "dogfood"
      ],
      "components": [
        "Mobile"
      ],
      "status": "Done",
      "created": "2026-03-02",
      "resolved": "2026-03-03",
      "fix_versions": [
        "3.0"
      ],
      "worklog_hours": 3,
      "comments": [
        {
          "author": "Priya Natarajan (Mobile)",
          "created": "2026-03-03",
          "body": "we weren't persisting the upload id after success. fixed in 3.0.0-b7"
        }
      ]
    },
    {
      "key": "FOPS-419",
      "issue_type": "Story",
      "summary": "Sync status indicator in WO header",
      "description": "Show 'x changes waiting', 'syncing', 'all synced' in the work order header. Design in Figma.",
      "labels": [],
      "components": [
        "Mobile"
      ],
      "status": "Done",
      "created": "2026-04-20",
      "resolved": "2026-04-28",
      "fix_versions": [
        "3.0"
      ],
      "worklog_hours": 9,
      "comments": [
        {
          "author": "Jordan Pike (Design)",
          "created": "2026-04-28",
          "body": "looks good on device, ship it"
        }
      ]
    }
  ]
}
