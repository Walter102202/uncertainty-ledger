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
  "id": "caso-02",
  "company": "Wavelength Health Inc. (Raleigh, North Carolina) sells ClinicFlow, a scheduling and patient intake SaaS for outpatient physical-therapy clinics. Engineering is in Raleigh.",
  "product_releases": [
    {
      "version": "5.1",
      "released": "2025-12-08",
      "notes": "online intake forms"
    },
    {
      "version": "5.2",
      "released": "2026-04-20",
      "notes": "video visits (telehealth) for all plans"
    }
  ],
  "epic": {
    "key": "CF-702",
    "summary": "Telehealth video visits - R&D and prototype",
    "description": "Clinics keep asking for video visits so they can stop using a separate app. Research the best way to add real-time video into ClinicFlow, prototype it and take it to GA in 5.2. Needs to work on patients' phones on bad connections. HIPAA BAA required.",
    "issue_type": "Epic",
    "labels": [
      "R&D",
      "telehealth"
    ],
    "components": [
      "Video",
      "Web"
    ],
    "status": "Done",
    "created": "2026-01-12",
    "resolved": "2026-04-17",
    "fix_versions": [
      "5.2"
    ]
  },
  "issues": [
    {
      "key": "CF-703",
      "issue_type": "Spike",
      "summary": "Compare video SDK vendors",
      "description": "Shortlist: Meetwire, CallBridge, Vyra. Criteria: BAA, price per participant-minute, React SDK, mobile web support, waiting room, recording off by default.",
      "labels": [
        "R&D"
      ],
      "components": [
        "Video"
      ],
      "status": "Done",
      "created": "2026-01-13",
      "resolved": "2026-01-23",
      "fix_versions": [],
      "worklog_hours": 22,
      "comments": [
        {
          "author": "Tomas Reyes (Frontend)",
          "created": "2026-01-20",
          "body": "Built the hello-world call from each vendor's quickstart. Meetwire: no BAA under the enterprise tier. Vyra: good quality but no lobby, we'd have to build it. CallBridge: BAA on Growth plan, built-in lobby, React hooks, $0.004/participant-min."
        },
        {
          "author": "Ama Boateng (Eng Lead)",
          "created": "2026-01-23",
          "body": "Going with CallBridge. Contract signed by legal 1/22."
        }
      ]
    },
    {
      "key": "CF-704",
      "issue_type": "Story",
      "summary": "Video visit room using CallBridge React SDK",
      "description": "Provider and patient join a room from the appointment page. Use CallBridge <Room> component + hooks.",
      "labels": [
        "telehealth"
      ],
      "components": [
        "Video",
        "Web"
      ],
      "status": "Done",
      "created": "2026-01-26",
      "resolved": "2026-02-13",
      "fix_versions": [
        "5.2"
      ],
      "worklog_hours": 46,
      "comments": [
        {
          "author": "Tomas Reyes (Frontend)",
          "created": "2026-01-29",
          "body": "followed their React quickstart, call working between two browsers in an afternoon. rest is wiring to appointments + our styling"
        },
        {
          "author": "Tomas Reyes (Frontend)",
          "created": "2026-02-12",
          "body": "PR #4410 merged"
        }
      ]
    },
    {
      "key": "CF-705",
      "issue_type": "Task",
      "summary": "Token endpoint for CallBridge rooms",
      "description": "Server mints short-lived room tokens. See CallBridge docs > Server-side tokens.",
      "labels": [
        "telehealth"
      ],
      "components": [
        "Video"
      ],
      "status": "Done",
      "created": "2026-01-27",
      "resolved": "2026-01-30",
      "fix_versions": [
        "5.2"
      ],
      "worklog_hours": 10,
      "comments": [
        {
          "author": "Ama Boateng (Eng Lead)",
          "created": "2026-01-30",
          "body": "per their docs, 15 min TTL, role=host for provider. done"
        }
      ]
    },
    {
      "key": "CF-706",
      "issue_type": "Spike",
      "summary": "Bad network behavior (patients on LTE / rural)",
      "description": "Clinics say a lot of patients are in rural areas. Check what happens on bad connections.",
      "labels": [
        "R&D"
      ],
      "components": [
        "Video"
      ],
      "status": "Done",
      "created": "2026-02-16",
      "resolved": "2026-02-19",
      "fix_versions": [
        "5.2"
      ],
      "worklog_hours": 14,
      "comments": [
        {
          "author": "Tomas Reyes (Frontend)",
          "created": "2026-02-18",
          "body": "Throttled to the 'Weak 3G' profile in Chrome devtools. Video freezes for ~5s then recovers. CallBridge support pointed us to the adaptiveBitrate + simulcast options in their config docs."
        },
        {
          "author": "Tomas Reyes (Frontend)",
          "created": "2026-02-19",
          "body": "Turned both on, re-ran the same profiles. Drops to audio-only + low-res video as their docs describe, no freezes over 1s. Good enough per Ama."
        }
      ]
    },
    {
      "key": "CF-707",
      "issue_type": "Story",
      "summary": "Waiting room using CallBridge lobby",
      "description": "Patient waits in a lobby until the provider admits them. Use the built-in lobby with our branding.",
      "labels": [
        "telehealth"
      ],
      "components": [
        "Video",
        "Web"
      ],
      "status": "Done",
      "created": "2026-02-16",
      "resolved": "2026-03-04",
      "fix_versions": [
        "5.2"
      ],
      "worklog_hours": 18,
      "comments": [
        {
          "author": "Tomas Reyes (Frontend)",
          "created": "2026-03-03",
          "body": "lobby works out of the box, mostly CSS to match our theme"
        }
      ]
    },
    {
      "key": "CF-708",
      "issue_type": "Bug",
      "summary": "Safari iOS: camera permission prompt loops",
      "description": "On iOS 17 Safari the camera permission prompt comes back after the patient taps Allow.",
      "labels": [
        "telehealth"
      ],
      "components": [
        "Video"
      ],
      "status": "Done",
      "created": "2026-03-09",
      "resolved": "2026-03-10",
      "fix_versions": [
        "5.2"
      ],
      "worklog_hours": 5,
      "comments": [
        {
          "author": "Tomas Reyes (Frontend)",
          "created": "2026-03-10",
          "body": "Known issue on the CallBridge status page, fix is to call getUserMedia only after a user tap. moved the call into the join button handler. fixed."
        }
      ]
    },
    {
      "key": "CF-709",
      "issue_type": "Task",
      "summary": "QA pass + clinic pilot (3 clinics)",
      "description": "Run the test plan and a 2-week pilot with 3 clinics before 5.2.",
      "labels": [
        "telehealth"
      ],
      "components": [
        "Video"
      ],
      "status": "Done",
      "created": "2026-03-16",
      "resolved": "2026-04-15",
      "fix_versions": [
        "5.2"
      ],
      "worklog_hours": 24,
      "comments": [
        {
          "author": "Leah Moreno (QA)",
          "created": "2026-04-14",
          "body": "Test plan 100% pass on Chrome/Safari/Edge + iOS/Android. Pilot: 212 visits, 3 support tickets (all patient audio settings)."
        }
      ]
    }
  ]
}
