/**
 * Evaluation dataset for semantic search quality assessment (M4).
 *
 * 50 curated queries across categories:
 *   - exact-title: should find the named title at or near rank 1
 *   - mood-theme: should return thematically relevant eligible titles
 *   - structured: contains year/type/similar-to constraints for LLM intent
 *   - subscription-restricted: eligibility invariant must hold regardless of wording
 *   - hebrew: Hebrew-language and Hebrew-context queries
 *
 * NOT run in CI (requires live DB + embeddings).
 * Run via: npx tsx --env-file .env.local scripts/eval-search.ts
 *
 * Quality targets (ESTIMATE — not benchmarked, to be measured after implementation):
 *   - Exact-title queries: target title in top 3 results
 *   - Mood/theme queries: ≥5 of top 10 results are thematically relevant
 *   - Subscription invariant: 100% of results are subscription-eligible (hard requirement)
 */

export interface EvalQuery {
  id: string;
  query: string;
  expectedRoute: "LEXICAL" | "HYBRID";
  language: "en" | "he";
  category:
    | "exact-title"
    | "mood-theme"
    | "structured"
    | "subscription-restricted"
    | "hebrew";
  /** Title(s) expected in top results — used for offline recall measurement */
  expectedTitles?: string[];
  notes?: string;
}

export const EVAL_QUERIES: EvalQuery[] = [
  // ── Exact title lookups (English) ─────────────────────────────────────────
  {
    id: "et-01",
    query: "Inception",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Inception"],
  },
  {
    id: "et-02",
    query: "The Dark Knight",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["The Dark Knight"],
  },
  {
    id: "et-03",
    query: "Breaking Bad",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Breaking Bad"],
  },
  {
    id: "et-04",
    query: "Game of Thrones",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Game of Thrones"],
  },
  {
    id: "et-05",
    query: "Ozark",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Ozark"],
  },
  {
    id: "et-06",
    query: "The Crown",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["The Crown"],
  },
  {
    id: "et-07",
    query: "Fleabag",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Fleabag"],
  },
  {
    id: "et-08",
    query: "Succession",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Succession"],
  },
  {
    id: "et-09",
    query: "Ted Lasso",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Ted Lasso"],
  },
  {
    id: "et-10",
    query: "Squid Game",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    expectedTitles: ["Squid Game"],
  },

  // ── Mood and theme queries ─────────────────────────────────────────────────
  {
    id: "mt-01",
    query: "dark psychological thriller",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface psychologically intense crime/thriller titles",
  },
  {
    id: "mt-02",
    query: "feel-good romantic comedy",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface light romantic comedies",
  },
  {
    id: "mt-03",
    query: "mind-bending sci-fi",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface conceptually complex sci-fi titles",
  },
  {
    id: "mt-04",
    query: "slow burn crime drama",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface methodical crime dramas like Ozark, Narcos",
  },
  {
    id: "mt-05",
    query: "heartwarming family movie",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface family-friendly uplifting movies",
  },
  {
    id: "mt-06",
    query: "intense survival thriller",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface survival-scenario thrillers",
  },
  {
    id: "mt-07",
    query: "funny animated series for adults",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface adult animation like BoJack Horseman",
  },
  {
    id: "mt-08",
    query: "emotional coming-of-age story",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface coming-of-age dramas",
  },
  {
    id: "mt-09",
    query: "mysterious detective thriller",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface detective/mystery procedurals",
  },
  {
    id: "mt-10",
    query: "dark comedy about death",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface dark comedies involving death/mortality",
  },
  {
    id: "mt-11",
    query: "binge-worthy drama series",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface highly engaging prestige dramas",
  },
  {
    id: "mt-12",
    query: "uplifting sports movie",
    expectedRoute: "HYBRID",
    language: "en",
    category: "mood-theme",
    notes: "Should surface feel-good sports films",
  },

  // ── Structured queries (year/type/similar-to for LLM intent) ──────────────
  {
    id: "st-01",
    query: "sci-fi series from the 90s",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM should extract: type=SERIES, yearMin=1990, yearMax=1999",
  },
  {
    id: "st-02",
    query: "comedy movies from the 2000s",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM should extract: type=MOVIE, yearMin=2000, yearMax=2009",
  },
  {
    id: "st-03",
    query: "something like Breaking Bad",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM should extract: similarTo='Breaking Bad'",
  },
  {
    id: "st-04",
    query: "crime drama series like Ozark",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM: type=SERIES, similarTo='Ozark'",
  },
  {
    id: "st-05",
    query: "animated movies for kids",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM: type=MOVIE. Embedding should capture kid-friendly animation",
  },
  {
    id: "st-06",
    query: "Korean drama series",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM: type=SERIES. Embedding should surface K-dramas",
  },
  {
    id: "st-07",
    query: "thriller movies from 2020",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM: type=MOVIE, yearMin=2020, yearMax=2020",
  },
  {
    id: "st-08",
    query: "shows from the 1980s",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM: type=SERIES, yearMin=1980, yearMax=1989",
  },

  // ── Subscription-restricted (eligibility invariant tests) ──────────────────
  {
    id: "sr-01",
    query: "documentaries on Netflix",
    expectedRoute: "HYBRID",
    language: "en",
    category: "subscription-restricted",
    notes:
      "Provider mention 'Netflix' must NOT affect eligibility filter. " +
      "Only the user's actual selected providers determine eligibility. " +
      "LLM must NOT extract 'Netflix' as a provider constraint.",
  },
  {
    id: "sr-02",
    query: "HBO series",
    expectedRoute: "HYBRID",
    language: "en",
    category: "subscription-restricted",
    notes:
      "Provider mention must be ignored by LLM intent. " +
      "Results must be filtered by DB eligibility, not LLM-extracted providers.",
  },
  {
    id: "sr-03",
    query: "Apple TV+ movies",
    expectedRoute: "HYBRID",
    language: "en",
    category: "subscription-restricted",
    notes: "Same as above. LLM strips provider names; eligibility from DB.",
  },
  {
    id: "sr-04",
    query: "best thrillers available on my subscriptions",
    expectedRoute: "HYBRID",
    language: "en",
    category: "subscription-restricted",
    notes:
      "Availability claim in query must NOT affect eligibility. " +
      "All results are subscription-eligible by DB filter regardless of this phrasing.",
  },
  {
    id: "sr-05",
    query: "movies I can watch right now",
    expectedRoute: "HYBRID",
    language: "en",
    category: "subscription-restricted",
    notes:
      "Availability intent in query. LLM extracts nothing (no structural constraints). " +
      "Embedding returns relevant titles; eligibility enforced by DB.",
  },

  // ── Hebrew queries ─────────────────────────────────────────────────────────
  {
    id: "he-01",
    query: "סרט אימה מפחיד",
    expectedRoute: "HYBRID",
    language: "he",
    category: "hebrew",
    notes: "Hebrew: 'scary horror movie'. Embedding should capture horror intent.",
  },
  {
    id: "he-02",
    query: "קומדיה רומנטית מצחיקה",
    expectedRoute: "HYBRID",
    language: "he",
    category: "hebrew",
    notes: "Hebrew: 'funny romantic comedy'.",
  },
  {
    id: "he-03",
    query: "דרמה פשע מתח",
    expectedRoute: "HYBRID",
    language: "he",
    category: "hebrew",
    notes: "Hebrew: 'crime drama suspense'.",
  },
  {
    id: "he-04",
    query: "סדרת אקשן",
    expectedRoute: "HYBRID",
    language: "he",
    category: "hebrew",
    notes: "Hebrew: 'action series'. Word count ≥5 check won't apply; needs semantic signal.",
  },
  {
    id: "he-05",
    query: "Breaking Bad",
    expectedRoute: "LEXICAL",
    language: "he",
    category: "hebrew",
    notes:
      "English title typed in Hebrew context. Should route LEXICAL and find the title.",
    expectedTitles: ["Breaking Bad"],
  },
  {
    id: "he-06",
    query: "משהו כמו פריינדז",
    expectedRoute: "HYBRID",
    language: "he",
    category: "hebrew",
    notes: "Hebrew: 'something like Friends'. SIMILAR_TO_PATTERN may not catch Hebrew 'כמו'.",
  },
  {
    id: "he-07",
    query: "סדרה מצחיקה לכל המשפחה",
    expectedRoute: "HYBRID",
    language: "he",
    category: "hebrew",
    notes: "Hebrew: 'funny series for the whole family'. ≥5 words → HYBRID.",
  },
  {
    id: "he-08",
    query: "סרט ריגול מותחן",
    expectedRoute: "HYBRID",
    language: "he",
    category: "hebrew",
    notes: "Hebrew: 'spy thriller movie'.",
  },

  // ── Edge cases ──────────────────────────────────────────────────────────────
  {
    id: "ec-01",
    query: "xyznonexistentquery12345",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    notes:
      "FR-024: should return honest empty state, not fabricated results. " +
      "No titles expected.",
    expectedTitles: [],
  },
  {
    id: "ec-02",
    query: "a",
    expectedRoute: "LEXICAL",
    language: "en",
    category: "exact-title",
    notes: "Single character query — LEXICAL fallback.",
  },
  {
    id: "ec-03",
    query: "movies from 2025 with unexpected twists and psychological depth",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes:
      "LLM: type=MOVIE, yearMin=2025. Embedding: psychological thriller depth. ≥5 words.",
  },
  {
    id: "ec-04",
    query: "The Lord of the Rings",
    expectedRoute: "HYBRID",
    language: "en",
    category: "exact-title",
    notes: "5-word title — routes HYBRID by word count. Exact boost should still surface it.",
    expectedTitles: ["The Lord of the Rings"],
  },
  {
    id: "ec-05",
    query: "true crime documentary series",
    expectedRoute: "HYBRID",
    language: "en",
    category: "structured",
    notes: "LLM: type=SERIES. Embedding: true crime documentaries.",
  },
];

/** Grouped by category for reporting */
export const EVAL_QUERIES_BY_CATEGORY = EVAL_QUERIES.reduce(
  (acc, q) => {
    const key = q.category;
    if (!acc[key]) acc[key] = [];
    acc[key]!.push(q);
    return acc;
  },
  {} as Record<EvalQuery["category"], EvalQuery[]>,
);
