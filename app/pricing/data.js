// `/pricing` — copy verbatim from H110_COPY_TANDA_A_LANDING.md, "PÁGINA 2 ·
// `/pricing`". Rebuilt from zero on LandingTemplate on 2026-09-10; nothing of
// the previous hand-built composition is carried over (DESIGN_DECISIONS.md).
//
// Plan prices are not written here: they come from PLAN_PRICES in
// components/neo/schema.jsx, which the SoftwareApplication schema reads too.

export const META = {
  title: "Credentialing Software Pricing, Published in Full | Sokndall",
  description:
    "Credentialing software pricing published in full: $79, $299 or $699 a month, with every feature in every plan. No quote process and no demo call ever.",
};

// on-page-seo.md §4 pattern: premise in the H1, the exact keyword in the first
// H2 below. The two sentences are set as two authored lines.
export const HERO = {
  eyebrow: "Pricing",
  title: ["No quote to get.", "No call to book."],
  sub:
    "Three plans, three prices, no quote process. Every plan has every feature. The difference is how many providers you track and how many people sign in.",
};

export const PLANS = {
  head: { title: "Credentialing software pricing: three plans, published" },
  plans: [
    {
      name: "Solo",
      desc: "One provider or a small solo practice",
      features: [
        "Up to 3 providers, 1 user",
        "$26.33 per provider per month",
        "Every feature, including the weekly digest",
      ],
    },
    {
      name: "Practice",
      highlighted: true,
      tag: "Most complete for a group practice",
      desc: "A group, or several practices, run by up to three people",
      features: ["Up to 15 providers, up to 3 users", "One practice or several, each kept apart", "$19.93 per provider per month", "Everything in Solo"],
    },
    {
      name: "Billing Co",
      // Brief 2026-09-09: names both audiences. The link to
      // /for-billing-companies stays, on "billing companies" only — that page
      // is written for them, not for a multi-TIN group (the brief's open item).
      desc: "For [billing companies](/for-billing-companies) and multi-TIN groups",
      features: [
        "Up to 50 providers across all clients",
        "Up to 10 users, scoped to their clients",
        "$13.98 per provider per month",
        "Client data isolated from client data",
      ],
    },
  ],
  note:
    "Need more than 15 in work? Add providers at $25/month each, up to 30; on Billing Co, $15/month each beyond 50. Both are billed on the next invoice. A provider whose applications are all approved or denied moves to maintenance: $6/month, and it doesn't count toward any of these limits. Every plan is monthly and cancels from Settings. Billing Co includes 10 users; each one after that is $39 a month. 14-day trial, card up front, nothing charged before day 15.",
  // Copy brief 2026-09-22: under the three plans, not inside the Billing Co
  // card — the reader still choosing between Practice and Billing Co is the one
  // who needs it. Never a response-time promise (founder, 2026-09-22), and the
  // policy comes before what it rules out, so it reads as policy and not as an
  // apology. "multi-client setup" rather than the plan name: a multi-TIN group
  // does not recognise itself in "Billing Co".
  ask:
    "Questions about multi-client setup before you buy? Email [support@sokndall.com](mailto:support@sokndall.com). Support is written only — no call to book, no calendar link.",
};

// EntityChooser — copy brief of 2026-09-09 ("selector por entidad"). Under the
// keyword H2 and above the price list, as an H3: the keyword H2 has to stay the
// page's first H2 (on-page-seo.md §4).
//
// Restructured by the founder on 2026-09-14, every word from the brief: the
// question becomes the heading, the old heading's first half becomes the pill,
// and the rest of the lead stays under the question. Confirmed by copywriting
// on 2026-09-14, which extended the lead back into its 92-179 range.
export const ENTITY = {
  pill: "Start with one question",
  // Authored lines for the section-size heading (≤21 per line).
  title: ["How many providers", "and people will", "be on it?"],
  lead:
    "That answer picks your plan. Practice and Billing Co both keep separate practices and tax IDs apart; what changes between them is capacity.",
  options: [
    { label: "Up to 3 providers, one person", body: "Solo. One practice, one tax ID." },
    { label: "Up to 15 providers, up to 3 people", body: "Practice, for one practice or several, each on its own tax ID." },
    { label: "More than 15 providers or 3 people", body: "Billing Co: up to 50 providers and 10 users, and more users at $39 a month each." },
  ],
  closing:
    "Solo holds one practice. Practice and Billing Co hold several, and count providers across all of them: an ASC on its own tax ID, or sites acquired under different ones, fit either plan.",
};

// COPY_LIMITS: ≤21 per authored H2 line. Line 4 is 22 — one over. Kept as
// approved and reported; the copy file's own shorter alternative changes the
// wording, and approved copy is not rewritten to fit.
export const UNITS = {
  head: {
    pill: "Provider vs. user",
    title: ["A provider is not", "a user, and the", "difference is the", "whole comparison"],
  },
  paras: [
    "A provider is a record being tracked: one clinician, with their credentials and their enrollment applications. A user is a person who logs in. A three-person front office managing forty clinicians is three users and forty providers. A solo practitioner who does her own paperwork is one of each.",
    "Sokndall charges by provider and includes users up to each plan's limit, with one exception: past ten users on Billing Co, each additional one is $39 a month. MedTrainer states in [its own FAQ](src:medtrainerProduct) that its pricing scales with the number of users and modules. Neither model is wrong. They are simply not comparable, and every published comparison of this category that puts two per-unit figures side by side without saying which unit is measuring something it did not measure.",
  ],
  closing: "When you ask a vendor what it costs, the first question back should be yours: costs per what?",
};

// Replaced whole by the copy brief of 2026-09-09: the same four figures, in
// two groups that are not comparable with each other (FigureBandSection
// `groups`). The two group closings were replaced on 2026-09-14 by one
// section closing under the three blocks (copywriting's reply of that date). Figure 4 is arithmetic on our own published price: $299 × 12 =
// $3,588, ÷ 15 = $239.20.
export const ANCHOR = {
  head: {
    pill: "Cost anchors",
    title: ["What this costs", "next to what else"],
    aside:
      "Four published figures, in two groups that are not comparable with each other. Two of them buy the work. Two of them buy software. Every figure states the unit it counts in, because that is where this comparison goes wrong.",
  },
  groups: [
    {
      title: "Paying someone to do the work",
      figures: [
        {
          label: "$600 to $2,400 per provider, per year",
          note: "Ongoing maintenance, outsourced. Unit: one provider. [Medicotech](src:medicotech) and [Medwave](src:medwave).",
        },
        {
          label: "$1,500 to $5,000 per provider, once",
          note: "Initial submissions across core payers. Unit: one provider. [Medicotech](src:medicotech).",
        },
      ],
    },
    {
      title: "Paying for software",
      figures: [
        {
          label: "$3,600 to $9,000 a year, 15 users",
          note: "[MedTrainer's own published guidance](src:medtrainerBlog). Unit: staff seats, not providers.",
        },
        {
          label: "$3,588 a year, 15 providers",
          note: "Sokndall Practice at $299 a month. Unit: providers tracked. $239 each.",
          ours: true,
        },
      ],
    },
  ],
  closing:
    "Outsourcing buys the work \u2014 nobody here verifies a licence with a board, files an application or calls a payer. Against software, this sits at the bottom of the same range, counted in providers rather than seats.",
};

// TrialTermsBlock. Each item in the copy is "label — explanation"; the row card
// sets the label as its title and the explanation beside it. The explanation's
// first letter is capitalised because it now opens its own block — the only
// typographic change made to the approved strings.
export const TRIAL = {
  head: { pill: "The trial", title: "How the trial works" },
  items: [
    // `kicker` and `fact` (2026-09-11): the step label and a short value set
    // large, each lifted from this item or from FAQ Q3 ("the first charge
    // lands on day 15"). Layout microcopy, pending copy review.
    {
      kicker: "Step 01",
      fact: "14 days",
      title: "14 days, full product",
      body: "Every feature from day one. Nothing is held back for the trial.",
    },
    {
      kicker: "Step 02",
      fact: "Day 15",
      title: "Card up front",
      body: "So you are not re-entering it when the trial ends and you decide to stay.",
    },
    {
      kicker: "Step 03",
      fact: "Self-serve",
      title: "Cancel from Settings",
      body: "Self-serve, no email required. The card is charged on day 15 if you do not.",
    },
  ],
};

export const FAQ = [
  {
    q: "How much does credentialing software cost?",
    a: "Sokndall costs $79, $299 or $699 a month. Across the rest of the category nobody publishes a number: symplr, Modio Health, MedTrainer and CredentialStream all require a demo first, and [Capterra records all four as contact-vendor-for-pricing](/best-credentialing-software). The one public figure any of them offers is [MedTrainer's own blog guidance](src:medtrainerBlog) of $3,600 to $9,000 a year for fifteen users, which counts seats rather than providers.",
  },
  {
    q: "Is there a free credentialing software?",
    a: "Not a real one. What exists is the free tier of a larger product, or a spreadsheet template — and [this site publishes one of those](/credentialing-spreadsheet-template), with the formulas already in it. Sokndall has a 14-day trial rather than a free plan, because a permanently free tier of a tracking tool tends to mean the tracking stops working at the moment it starts mattering.",
  },
  {
    q: "What happens if I cancel during the trial?",
    a: "Nothing is charged. The card goes in at signup so that nothing has to be re-entered later, but the first charge lands on day 15. Cancel from Settings before then and it does not happen. There is no cancellation form, no retention call, and no email you have to send to a person. Your data stays exportable as CSV either way.",
  },
  {
    q: "Do you charge per provider or per user?",
    // Answer replaced by copywriting on 2026-09-14: the old one said users are
    // "included rather than billed", half false since the $39 additional user.
    a: "Per provider. A provider is a clinician whose credentials and enrollments you track; a user is someone who logs in. Solo includes 3 providers and 1 user, Practice 15 and 3, Billing Co 50 and 10. Users are included up to those limits rather than billed on top. Billing Co is the one exception: past ten users, each additional one is $39 a month.",
  },
  {
    q: "Is there an onboarding fee?",
    a: "No. There is no setup fee, no implementation cost, no paid migration and no training package. Spreadsheet import is built into the product, with a preview before anything commits. This is worth asking every vendor in the category separately from the license price, because implementation and training are frequently quoted as their own line and are not always mentioned unprompted.",
  },
  {
    q: "What counts as a provider?",
    a: "Anyone you track credentials or enrollment records for — physicians, nurse practitioners, physician assistants, therapists, BCBAs, dietitians, physical therapists. If they have an NPI and a payer relationship you are maintaining, they count. Mark someone inactive and they stop counting against your plan limit immediately, so a departing clinician does not keep occupying a slot.",
  },
];

export const CLOSING = {
  title: "Start the 14-day trial, no call needed",
  body: "Card up front, cancel yourself from Settings before day 15. Nothing on this page changes after you sign up.",
  primary: { label: "Start 14-day trial", href: "/start" },
};

// PlanFeatureMatrix and the security line — copywriting brief of 2026-09-09,
// added to Page 2 without replacing anything in the Tanda A copy. Placed after
// the price list and before the provider-vs-user section: the table shows,
// that section explains.
// Two decisions on the brief (DESIGN_DECISIONS.md, 2026-09-12):
//   - rows 5 and 6 consolidated into "Aggregate and scoped client views", as
//     the copywriter recommended, so the caption's "two rows" is true as
//     written (the multi-client rows are the organizations row and this one);
//   - the "Document storage" row is left out: its figures are [PEND] and no
//     storage limit exists in the product config, and the brief says a row
//     without them does not ship.
// The providers and users rows are not written here: page.jsx builds them from
// PLAN_PRICES, the same data the list and the Offer schema read.
// `pill` is a structural label written by design, pending copy review.
export const MATRIX = {
  head: {
    pill: "Plan comparison",
    title: ["What changes between", "the three plans"],
    note:
      "Three plans, one product. What changes is how many providers you track and how many people sign in.",
  },
  plans: ["Solo", "Practice", "Billing Co"],
  // Brief 2026-09-09 (entity chooser), cell 0.3 corrected by copy on
  // 2026-09-14 ("Several" → "No limit"): the first row, above "Providers
  // tracked" — the decision axis; below, the table reads as a size ladder.
  first: [{ label: "Separate tax IDs", cells: ["One", "No limit", "No limit"] }],
  // Brief 2026-09-09 (anchors): after "Users included". "Not available" is
  // printed as text, never an empty cell or a dash (DESIGN_RULES §2 regla 3).
  afterUsers: [
    { label: "Additional users", cells: ["Not available", "Not available", "$39 a month each"] },
    { label: "Additional providers", cells: ["Not available", "$25 a month each, up to 30", "$15 a month each"] },
    { label: "Providers in maintenance", cells: ["Not available", "$6 a month each", "$6 a month each"] },
  ],
  rows: [
    { label: "Separate client organizations", cells: ["Not included", "Included", "Included"] },
    { label: "Aggregate and scoped client views", cells: ["Not included", "Included", "Included"] },
    { label: "Every tracking feature", cells: ["Included", "Included", "Included"] },
  ],
  // Caption rewritten by copywriting on 2026-09-14 against the seven rows
  // (the first one stopped being true with the tax-ID and additional-users
  // rows; a first rewrite named a storage row the table does not have). It
  // covers every row without naming any but the decision axis: capability,
  // scale, or parity. If a different capability enters the table, it stops
  // being true and copy has to hear about it.
  caption:
    "Solo keeps one practice; Practice and Billing Co keep several apart. The other rows are scale, or identical in all three columns.",
  // The security line, stated as a fact rather than as an answer to SOC 2
  // (the brief's reasoning). No badge, shield or seal may be added beside it:
  // that would imply an accreditation that does not exist (DESIGN_RULES §2
  // regla 6). Pending the same legal review as home Section 7, item 3.
  security:
    "No patient data enters the system at any point, so there is no PHI to expose. Each client organization's data is isolated at the database level.",
};

// The provider-versus-user diagram beside the UNITS section: the copy's own
// example, drawn. Counts and wording come from UNITS.paras[0]; nothing here is
// a customer figure.
export const UNITS_DIAGRAM = {
  rows: [
    { count: 3, unit: "users", note: "A user is a person who logs in.", kind: "person" },
    { count: 40, unit: "providers", note: "A provider is a record being tracked.", kind: "record" },
  ],
  caption: "A three-person front office managing forty clinicians is three users and forty providers.",
};
