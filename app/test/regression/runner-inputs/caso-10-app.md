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
  "id": "caso-10",
  "company": "Halden Imaging Ltd (Edinburgh, UK) sells VeriFace, an API that banks and letting agents use to check that the photo on an uploaded ID document matches a live selfie. Engineering is in Edinburgh.",
  "product_releases": [
    {
      "version": "5.0",
      "released": "2025-09-29",
      "notes": "liveness check v2"
    },
    {
      "version": "5.4",
      "released": "2026-06-15",
      "notes": "document tamper checks: font and MRZ consistency"
    }
  ],
  "epic": {
    "key": "VF-740",
    "summary": "R&D spike: detect AI-regenerated faces on ID document photos",
    "description": "Fraud teams at two customers report ID cards where the face was replaced or regenerated with an image model, then printed and re-photographed. Our face match passes these because the face matches the selfie (it's the fraudster's face). Goal: flag ID photos whose face region was generated or edited, working from the phone photo of the card we receive (JPEG, often quality 70-85, glare, moire). Target: catch 80%+ at 1% false flags.",
    "issue_type": "Epic",
    "labels": [
      "R&D",
      "fraud"
    ],
    "components": [
      "Vision",
      "Fraud"
    ],
    "status": "Closed",
    "created": "2026-01-12",
    "resolved": "2026-07-31",
    "fix_versions": []
  },
  "issues": [
    {
      "key": "VF-741",
      "issue_type": "Task",
      "summary": "Build eval set: genuine vs regenerated ID photos",
      "description": "Genuine: 3,000 consented card photos from our pilot. Fake: regenerate the face region with 4 open image models + 2 commercial ones, print on PVC card stock, re-photograph with 6 phones.",
      "labels": [
        "fraud"
      ],
      "components": [
        "Vision"
      ],
      "status": "Done",
      "created": "2026-01-13",
      "resolved": "2026-02-13",
      "fix_versions": [],
      "worklog_hours": 60,
      "comments": [
        {
          "author": "Eilidh Fraser (ML)",
          "created": "2026-02-13",
          "body": "Done: 3,000 genuine / 2,400 fake (400 per generator, A-F). Generators E and F held out entirely for testing."
        }
      ]
    },
    {
      "key": "VF-742",
      "issue_type": "Spike",
      "summary": "Frequency artifacts (spectral peaks) in face region",
      "description": "Image generators leave upsampling peaks in the spectrum. Check if they survive our capture chain.",
      "labels": [
        "fraud"
      ],
      "components": [
        "Vision"
      ],
      "status": "Done",
      "created": "2026-02-16",
      "resolved": "2026-02-27",
      "fix_versions": [],
      "worklog_hours": 32,
      "comments": [
        {
          "author": "Eilidh Fraser (ML)",
          "created": "2026-02-27",
          "body": "Works on the digital files (AUC 0.97) but after print + re-photo the upsampling peaks are gone, buried under the print halftone + moire. AUC 0.58 on the re-photographed set. Dead end for our input."
        }
      ]
    },
    {
      "key": "VF-743",
      "issue_type": "Spike",
      "summary": "Noise consistency between face and rest of card",
      "description": "Compare noise residuals of the face region vs the card background.",
      "labels": [
        "fraud"
      ],
      "components": [
        "Vision"
      ],
      "status": "Done",
      "created": "2026-03-02",
      "resolved": "2026-03-18",
      "fix_versions": [],
      "worklog_hours": 40,
      "comments": [
        {
          "author": "Arjun Mehta (ML)",
          "created": "2026-03-18",
          "body": "Idea was that a face printed from a generated image would carry different noise than the rest of the card. But everything on the card goes through the same printer + same phone camera, so the residuals look the same. AUC 0.55. JPEG at q70 wipes what's left."
        }
      ]
    },
    {
      "key": "VF-744",
      "issue_type": "Spike",
      "summary": "Train classifier on face crops",
      "description": "Supervised model on face crops from VF-741.",
      "labels": [
        "fraud"
      ],
      "components": [
        "Vision"
      ],
      "status": "Done",
      "created": "2026-03-23",
      "resolved": "2026-05-19",
      "fix_versions": [],
      "worklog_hours": 88,
      "comments": [
        {
          "author": "Eilidh Fraser (ML)",
          "created": "2026-04-10",
          "body": "EfficientNet-B3 on face crops, trained on generators A-D: 96% catch @1% FPR on A-D test, 61% on held-out E, 49% on F. It learns the generator, not the fakeness."
        },
        {
          "author": "Arjun Mehta (ML)",
          "created": "2026-04-30",
          "body": "Heavy augmentation (simulated print/halftone, JPEG 60-90, blur) + 800 extra fakes from 2 new generators (G, H) in training: E 66%, F 57%. Still far from 80."
        },
        {
          "author": "Eilidh Fraser (ML)",
          "created": "2026-05-19",
          "body": "Patch-level model on skin texture + eye/teeth regions only: E 63%, F 60%. Same ceiling."
        }
      ]
    },
    {
      "key": "VF-745",
      "issue_type": "Spike",
      "summary": "Can our fraud analysts tell?",
      "description": "Blind test: 3 senior analysts on 200 images (100 genuine / 100 fake).",
      "labels": [
        "fraud"
      ],
      "components": [
        "Fraud"
      ],
      "status": "Done",
      "created": "2026-05-25",
      "resolved": "2026-05-29",
      "fix_versions": [],
      "worklog_hours": 6,
      "comments": [
        {
          "author": "Arjun Mehta (ML)",
          "created": "2026-05-29",
          "body": "analysts averaged 54%. so no human signal to build labels from beyond knowing which generator made it."
        }
      ]
    },
    {
      "key": "VF-746",
      "issue_type": "Task",
      "summary": "Write-up + decision",
      "description": "Summarise results, recommend go/no-go.",
      "labels": [
        "fraud"
      ],
      "components": [
        "Vision"
      ],
      "status": "Done",
      "created": "2026-07-13",
      "resolved": "2026-07-31",
      "fix_versions": [],
      "worklog_hours": 10,
      "comments": [
        {
          "author": "Eilidh Fraser (ML)",
          "created": "2026-07-24",
          "body": "Write-up in Confluence 'Regenerated ID faces - findings'. Summary: after print + re-photo at customer JPEG quality, none of the 4 approaches gets above 66% on unseen generators at 1% FPR. Spectral and noise cues are destroyed by the print/capture chain; learned classifiers fit the generator. We don't see a path to 80% from a single image."
        },
        {
          "author": "Kirsty Baird (Head of Product)",
          "created": "2026-07-31",
          "body": "Closing, not shipping. Will revisit if we get NFC chip photo access, which avoids the print step entirely."
        }
      ]
    }
  ]
}
