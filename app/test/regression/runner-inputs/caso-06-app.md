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
  "id": "caso-06",
  "company": "Brightloom Money Ltd (Manchester, UK) makes Brightloom, a budgeting app for iOS and Android that links to users' bank accounts through open banking. Engineering and product are in Manchester.",
  "product_releases": [
    {
      "version": "4.0",
      "released": "2025-10-14",
      "notes": "shared budgets for couples"
    },
    {
      "version": "4.3",
      "released": "2026-04-27",
      "notes": "new onboarding"
    }
  ],
  "epic": {
    "key": "BL-1020",
    "summary": "Onboarding drop-off research",
    "description": "Only 38% of new installs finish onboarding (bank linked + first budget created). Run a discovery/research spike to find out why users drop off and test solutions, then build the winning flow for 4.3.",
    "issue_type": "Epic",
    "labels": [
      "research",
      "R&D",
      "discovery"
    ],
    "components": [
      "Onboarding",
      "Mobile"
    ],
    "status": "Done",
    "created": "2026-01-19",
    "resolved": "2026-04-24",
    "fix_versions": [
      "4.3"
    ]
  },
  "issues": [
    {
      "key": "BL-1021",
      "issue_type": "Spike",
      "summary": "User interviews: people who dropped off",
      "description": "Recruit 8 users who installed but didn't link a bank. 30 min calls.",
      "labels": [
        "research"
      ],
      "components": [
        "Onboarding"
      ],
      "status": "Done",
      "created": "2026-01-20",
      "resolved": "2026-02-03",
      "fix_versions": [],
      "worklog_hours": 20,
      "comments": [
        {
          "author": "Freya Oduya (Product Design)",
          "created": "2026-02-03",
          "body": "8 done. 6/8 stopped at the bank linking screen. Main themes: don't trust giving an app access to their bank (even though it's open banking), screen looked 'scammy', too much text."
        }
      ]
    },
    {
      "key": "BL-1022",
      "issue_type": "Spike",
      "summary": "In-app survey when users leave the bank-linking screen",
      "description": "One question, 4 options + free text.",
      "labels": [
        "research"
      ],
      "components": [
        "Onboarding"
      ],
      "status": "Done",
      "created": "2026-01-26",
      "resolved": "2026-02-09",
      "fix_versions": [],
      "worklog_hours": 6,
      "comments": [
        {
          "author": "Freya Oduya (Product Design)",
          "created": "2026-02-09",
          "body": "1,140 responses. 'not sure it's safe' 44%, 'will do it later' 31%, 'my bank isn't listed' 9%, other 16%"
        }
      ]
    },
    {
      "key": "BL-1023",
      "issue_type": "Spike",
      "summary": "Competitor teardown",
      "description": "Screen-record the onboarding of 4 budgeting apps.",
      "labels": [
        "research"
      ],
      "components": [
        "Onboarding"
      ],
      "status": "Done",
      "created": "2026-01-26",
      "resolved": "2026-01-30",
      "fix_versions": [],
      "worklog_hours": 8,
      "comments": [
        {
          "author": "Freya Oduya (Product Design)",
          "created": "2026-01-30",
          "body": "Most of them put a short 'how open banking works' explainer + FCA badge before the bank list. 2 of 4 let you skip linking."
        }
      ]
    },
    {
      "key": "BL-1024",
      "issue_type": "Spike",
      "summary": "A/B test 3 onboarding variants",
      "description": "A: current. B: 3 steps instead of 6, explainer card before the bank list, FCA reg number visible. C: B + let users build a budget before linking. Use our feature flags + analytics funnels.",
      "labels": [
        "research",
        "R&D"
      ],
      "components": [
        "Onboarding",
        "Mobile"
      ],
      "status": "Done",
      "created": "2026-02-16",
      "resolved": "2026-03-23",
      "fix_versions": [],
      "worklog_hours": 24,
      "comments": [
        {
          "author": "Joe Whitfield (Mobile)",
          "created": "2026-03-02",
          "body": "variants behind flags, 33/33/33 split from today"
        },
        {
          "author": "Freya Oduya (Product Design)",
          "created": "2026-03-23",
          "body": "3 weeks, ~21k installs. Completion: A 38%, B 49%, C 46%. B wins. C users who skipped linking mostly never came back."
        }
      ]
    },
    {
      "key": "BL-1025",
      "issue_type": "Story",
      "summary": "Build onboarding variant B for everyone",
      "description": "Copy, illustrations, explainer card, FCA badge, 3-step flow. Remove old screens.",
      "labels": [],
      "components": [
        "Onboarding",
        "Mobile"
      ],
      "status": "Done",
      "created": "2026-03-24",
      "resolved": "2026-04-15",
      "fix_versions": [
        "4.3"
      ],
      "worklog_hours": 34,
      "comments": [
        {
          "author": "Joe Whitfield (Mobile)",
          "created": "2026-04-15",
          "body": "done. new illustrations from Freya, copy from marketing. old screens removed."
        }
      ]
    },
    {
      "key": "BL-1026",
      "issue_type": "Bug",
      "summary": "Explainer card text cut off on iPhone SE",
      "description": "Last line of the card is hidden with large text setting.",
      "labels": [],
      "components": [
        "Mobile"
      ],
      "status": "Done",
      "created": "2026-04-16",
      "resolved": "2026-04-17",
      "fix_versions": [
        "4.3"
      ],
      "worklog_hours": 2,
      "comments": [
        {
          "author": "Joe Whitfield (Mobile)",
          "created": "2026-04-17",
          "body": "dynamic type scaling, fixed"
        }
      ]
    }
  ]
}
