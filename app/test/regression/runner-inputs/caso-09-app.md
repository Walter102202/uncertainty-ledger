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
  "id": "caso-09",
  "company": "Lumacart Inc. (Denver, Colorado) sells site search for online stores as a SaaS; merchants embed its search box and results page. Engineering is in Denver.",
  "product_releases": [
    {
      "version": "1.12",
      "released": "2025-08-11",
      "notes": "facets v2"
    },
    {
      "version": "2.0",
      "released": "2026-03-02",
      "notes": "semantic (vector) search generally available to all merchants"
    },
    {
      "version": "2.1",
      "released": "2026-05-18",
      "notes": "fixes, synonyms admin"
    }
  ],
  "epic": {
    "key": "LC-2210",
    "summary": "Semantic search R&D - phase 2",
    "description": "Phase 2 of the semantic search program after GA. Improve relevance and robustness of vector search across all merchant catalogs and languages, based on what we learn from production traffic.",
    "issue_type": "Epic",
    "labels": [
      "R&D",
      "semantic-search"
    ],
    "components": [
      "Search",
      "Indexing"
    ],
    "status": "Done",
    "created": "2026-03-09",
    "resolved": "2026-05-15",
    "fix_versions": [
      "2.1"
    ]
  },
  "issues": [
    {
      "key": "LC-2211",
      "issue_type": "Bug",
      "summary": "500 on queries containing emoji",
      "description": "Merchant Pinecrest Outfitters (support #8812): queries like 'red dress' followed by a dress emoji return HTTP 500.",
      "labels": [
        "semantic-search"
      ],
      "components": [
        "Search"
      ],
      "status": "Done",
      "created": "2026-03-10",
      "resolved": "2026-03-11",
      "fix_versions": [
        "2.1"
      ],
      "worklog_hours": 3,
      "comments": [
        {
          "author": "Ivy Tran (Search)",
          "created": "2026-03-11",
          "body": "tokenizer returns an empty list for emoji-only tokens and the embedder throws on empty input. guard + test. Pinecrest confirmed fixed."
        }
      ]
    },
    {
      "key": "LC-2212",
      "issue_type": "Bug",
      "summary": "German stores: semantic results empty",
      "description": "3 DE merchants report no semantic results, keyword results fine.",
      "labels": [
        "semantic-search"
      ],
      "components": [
        "Indexing"
      ],
      "status": "Done",
      "created": "2026-03-12",
      "resolved": "2026-03-13",
      "fix_versions": [
        "2.1"
      ],
      "worklog_hours": 5,
      "comments": [
        {
          "author": "Ivy Tran (Search)",
          "created": "2026-03-13",
          "body": "indexes for those 3 tenants were created without the multilingual model flag (onboarding script default). re-created them with model=multilingual-v2. fixed."
        }
      ]
    },
    {
      "key": "LC-2213",
      "issue_type": "Bug",
      "summary": "Reindex job OOM for catalogs > 2M SKUs",
      "description": "Nightly reindex killed for the 2 biggest merchants.",
      "labels": [
        "semantic-search",
        "R&D"
      ],
      "components": [
        "Indexing"
      ],
      "status": "Done",
      "created": "2026-03-20",
      "resolved": "2026-03-24",
      "fix_versions": [
        "2.1"
      ],
      "worklog_hours": 8,
      "comments": [
        {
          "author": "Mateo Silva (Indexing)",
          "created": "2026-03-24",
          "body": "job loads 10k docs per batch into the embedder. The vector store docs say max 4k per upsert anyway, we were getting retried + duplicated. set batch to 2k, memory flat at 1.1GB. done"
        }
      ]
    },
    {
      "key": "LC-2214",
      "issue_type": "Task",
      "summary": "Upgrade embedding client lib 3.1 -> 3.4",
      "description": "3.1 is end of support in June.",
      "labels": [
        "semantic-search"
      ],
      "components": [
        "Search"
      ],
      "status": "Done",
      "created": "2026-04-01",
      "resolved": "2026-04-02",
      "fix_versions": [
        "2.1"
      ],
      "worklog_hours": 6,
      "comments": [
        {
          "author": "Mateo Silva (Indexing)",
          "created": "2026-04-02",
          "body": "followed their migration guide, renamed 2 params. tests green."
        }
      ]
    },
    {
      "key": "LC-2215",
      "issue_type": "Bug",
      "summary": "Facet counts wrong after semantic results merge",
      "description": "Counts include products that the semantic score cutoff filtered out.",
      "labels": [
        "semantic-search"
      ],
      "components": [
        "Search"
      ],
      "status": "Done",
      "created": "2026-04-06",
      "resolved": "2026-04-07",
      "fix_versions": [
        "2.1"
      ],
      "worklog_hours": 6,
      "comments": [
        {
          "author": "Ivy Tran (Search)",
          "created": "2026-04-07",
          "body": "we computed facets before applying the score cutoff. moved it after. fixed"
        }
      ]
    },
    {
      "key": "LC-2216",
      "issue_type": "Story",
      "summary": "Synonyms admin page",
      "description": "Merchants can add synonyms (e.g. 'tee' = 't-shirt') that we apply to both the keyword and the semantic query.",
      "labels": [
        "semantic-search"
      ],
      "components": [
        "Search",
        "Admin"
      ],
      "status": "Done",
      "created": "2026-04-13",
      "resolved": "2026-05-08",
      "fix_versions": [
        "2.1"
      ],
      "worklog_hours": 22,
      "comments": [
        {
          "author": "Ivy Tran (Search)",
          "created": "2026-05-06",
          "body": "uses the existing synonyms table from keyword search, just new UI + passing the expanded query to the embedder"
        }
      ]
    },
    {
      "key": "LC-2217",
      "issue_type": "Bug",
      "summary": "Price shows in USD for CAD stores in semantic results widget",
      "description": "Reported by 2 Canadian merchants.",
      "labels": [
        "semantic-search"
      ],
      "components": [
        "Widget"
      ],
      "status": "Done",
      "created": "2026-05-11",
      "resolved": "2026-05-12",
      "fix_versions": [
        "2.1"
      ],
      "worklog_hours": 2,
      "comments": [
        {
          "author": "Mateo Silva (Indexing)",
          "created": "2026-05-12",
          "body": "widget template used the default currency. fixed"
        }
      ]
    }
  ]
}
