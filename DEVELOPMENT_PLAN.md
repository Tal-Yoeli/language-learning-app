# Development Plan — Adaptive Language Tutor Upgrade

Living document. Update at the end of every phase so work can resume in a new
conversation without losing context. The full product brief (Hebrew) was given
in the Phase 0 conversation on 2026-11-30; its requirements are summarised in
§5 and the phase plan in §6.

| Phase | Status | Approved |
| --- | --- | --- |
| 0 — Project analysis | **Done** (2026-11-30) | — |
| 1 — Lesson engine MVP | **Implemented and deployed** (2026-11-30); awaiting your test | ☑ (started 2026-11-30) |
| 2 — Learner model & adaptivity | **Done** (2026-12-02/03; merged in PRs #4, #5). Migration still to apply | ☑ (started 2026-12-02) |
| 3 — Progress tab & navigation | **Done** (2026-12-04; merged in PR #6) | ☑ (started 2026-12-04) |
| 4 — Audio & AI tutor | **In progress** (2026-12-09): story stage, library by level, error correction as a choice, stories by level done; dictation, speaking and AI chat to come | ☑ (started 2026-12-08) |
| 5 — Curriculum & personalisation | Not started | ☐ |
| 6 — Multi-user readiness | Not started | ☐ |

Workflow rules (from the brief): one phase at a time; short plan before each
phase; reuse existing code; no broad refactors; never harm the flashcard
engine; never delete libraries/words/history; additive DB migrations only, with
rollback notes; tests for new logic + regression run; report at end of phase;
**do not start the next phase without explicit approval.**

---

## 1. What the app is today (Phase 0 findings)

### Stack and runtime

- Expo **SDK 54** (`expo ~54.0.36`), React Native 0.81, React 19.1, TypeScript.
  Runs on iPhone through **Expo Go** and as a responsive website
  (react-native-web, deployed to Netlify) from one codebase.
- `AGENTS.md` says to read the **Expo v56** docs before writing code, but the
  project is on SDK 54. See risk R1.
- Backend: Supabase (auth, Postgres, Edge Functions in Deno). All OpenAI calls
  go through Edge Functions; the API key never reaches the client.
- Tests: `npm run test:learning` — Node's built-in test runner with
  `--experimental-strip-types`, pure modules only. **74/74 pass** at Phase 0.
  No component/UI tests. `npm run typecheck` needs `node_modules` (not
  installed in this worktree; the main checkout has them).

### Code layout

| Area | Files | Notes |
| --- | --- | --- |
| Entry | `App.tsx` → `AuthGate` → `src/AppV5.tsx` | |
| Whole UI + state | `src/AppV5.tsx` (**4,808 lines**) | All four tabs, all state, lesson flow, media, backup. Monolith. |
| Flashcard scheduling | `src/lib/learning.ts` | SM-2-style: 4 grades, ease, streak, interval cap 90d, `practiceWeight`, `buildPracticeQueue`, `cardStrength`, `normalizeAnswer`, `summarizeLessonOutcomes`. Well tested. |
| Engagement | `src/lib/engagement.ts` | XP, streak, `DAILY_GOAL = 10` units, 365-day history, calendar, milestones. |
| Sync | `src/lib/cloudSync.ts`, `useCloudSync.ts`, `syncDecision.ts` | Two jsonb documents (`library`, `activity`) in `public.user_state`, last-write-wins per document, conflict dialog on first sign-in. |
| AI client | `src/lib/aiFunctions.ts` | `invokeFunction` with timeouts and readable errors. |
| Platform shims | `src/platform/*` (+ `.web.ts`) | Audio recording, speech cache, pickers, backup. |
| UI kit | `src/ui/*` | `AppShell` (tab bar / sidebar), dialogs, `MasteryRing`, calendar, breakpoints. |
| Edge Functions | `supabase/functions/*` | `analyze-learning-material`, `generate-themed-deck`, `evaluate-translation`, `pronunciation-feedback`, `synthesize-speech`, `approve-user`, `notify-signup`. |
| Shared server | `_shared/openai.ts`, `auth.ts`, `pricing.ts`, `costMath.ts`, `cors.ts` | Responses API with strict `json_schema`, upstream timeout, per-user spend reservation/commit/refund. |

### Data model (local + synced)

```
LibraryState v5 { motherTongue, languages[ { id, name, speechLocale,
  decks[ { id, name, cards[ Flashcard ] } ] } ], selectedLanguageId, selectedDeckId }
Flashcard { id, term, translation, example, exampleTranslation,
  known, missed, streak, ease, intervalDays, nextReviewAt }
ActivityState { totalXp, todayXp, streakDays, lastActiveDate, todayDate,
  todayProgress, lessonsCompleted, perfectLessons, history{date:units} }
```

- AsyncStorage keys: `language-learning/library/v5`, `.../activity/v1`,
  `.../review-direction/v1`, `.../sync/v1`; legacy v1–v4 keys are still read
  for migration (`normalizeLibrary`, `normalizeCard`).
- Supabase: `profiles` (approval, monthly budget), `ai_usage` / spend
  functions, `user_state`. `schema.sql` has unused legacy `flashcards` /
  `card_reviews` tables.
- Backup: JSON share (iOS) / file download + restore (web).

### The four tabs, as actually implemented

- **Today** (`renderLibrary`): greeting, daily goal + streak, "Start a lesson",
  Quick review flashcards (4 grades, both directions, edit/delete in place),
  deck browser with search ("All cards"), mastery rings, practice calendar,
  milestones, library management (languages, decks, rename/delete, **AI deck
  from a goal**), backup/restore. The "Add cards" button just navigates to the
  Add tab.
- **Lesson** (`renderLesson`): picks up to 10 random cards from the selected
  deck, makes ≤10 translation questions in both directions, checks locally
  (`isLocallyAcceptableAnswer`) and falls back to the `evaluate-translation`
  AI call; "count my answer as correct", "I don't know", retry mistakes; then a
  speaking stage (TTS playback, record, transcript-based feedback). On
  completion it **writes to card scheduling** (`summarizeLessonOutcomes` →
  `good`/`again`) and awards XP. Lesson state is React state only — **it is
  not persisted and cannot be resumed.**
- **Add** (`renderAdd`): manual card form (term, translation, optional example
  + translation) with a destination selector. This is the only manual
  add-card form in the app.
- **AI** (`renderAi`, "AI studio"): two workspaces — *Create cards* (paste
  text in full-text or pairs mode, photo, camera, PDF → preview → choose →
  save) and *Speaking* (choose sentence, listen, record or type, get
  feedback). Shows remaining monthly budget.
  **There is no free chat with the model today.** The brief assumes one
  exists; it has to be built (planned for Phase 4, reusing the Phase 1 tutor
  conversation function).

### AI connection

- OpenAI Responses API, default text model `gpt-5.4-mini`
  (`OPENAI_TEXT_MODEL`), transcription `gpt-4o-transcribe`, TTS
  `gpt-4o-mini-tts` voice `marin` (flagged as deprecated in the July audit).
- Every function: approval check → spend reservation → OpenAI call with
  strict JSON schema → record actual cost, or refund if never dispatched.
- Budget: $0.50/month per non-owner account, owner exempt. A call reserves a
  flat provisional amount first, so the number of calls per month for a
  non-owner is limited — relevant to multi-call lessons (Phase 6).
- Client timeouts 20–60 s; no automatic retries (deliberate, calls are paid).

### What can be reused directly

| Need in the brief | Existing piece |
| --- | --- |
| Answer normalisation (accents, diacritics, punctuation) | `normalizeAnswer`, `isLocallyAcceptableAnswer` |
| Weak words for warm-up / 20% reinforcement | `cardStrength`, `practiceWeight`, `ease`, `streak` |
| Structured AI generation + cost control | Edge Function pattern + `_shared/*` |
| Semantic answer checking | `evaluate-translation` (extend into a richer evaluator) |
| Listening in lessons | `synthesize-speech` + `speechCache` (works today) |
| Speaking practice | recorder + `pronunciation-feedback` |
| Adding words from a lesson to the deck | `saveGeneratedCards` / card shape |
| Daily progress, XP, streak | `engagement.ts` (`recordActivity`) |
| Persistence + cross-device sync | AsyncStorage + `user_state` pattern |
| Responsive layout | `AppShell`, `useResponsiveLayout`, columns |

---

## 2. Gap analysis against the brief

| Brief area | Status | Gap |
| --- | --- | --- |
| Spaced repetition | **Exists, good** | Keep untouched. |
| Lesson around a communicative goal, 6 stages | Missing | Current lesson is a translation quiz. |
| Comprehensible input with tap-to-gloss | Missing | |
| Grammar focus | Missing | |
| Varied exercises (MCQ, cloze, word order, error correction…) | Missing | Only free-text translation. |
| Real-life task with AI conversation | Missing | No chat function at all. |
| Lesson summary + add new words | Partial | Results list exists; no learning summary. |
| Resume interrupted lesson | Missing | |
| Saved generated lessons | Missing | |
| Learner model (profile, skills, grammar, vocab knowledge types) | Missing | Only per-card SRS counters. |
| Error tracking | Missing | Wrong answers are not stored. |
| Difficulty controller | Missing | |
| Curriculum / CEFR / can-do map | Missing | |
| Interests and goals | Missing | |
| Progress tab | Missing | Some progress lives in Today (calendar, milestones, mastery). |
| AI tutor chat | Missing | |
| Effectiveness data (7/30-day retention, hints, durations, ratings) | Missing | |
| Multi-user / multi-language | **Foundation exists** | Accounts, RLS, per-user budget, language folders. |

---

## 3. Risks, constraints, dependencies

- **R1 — Expo version.** Project is SDK 54; `AGENTS.md` points at v56 docs.
  Expo Go from the App Store only runs the SDK it was built for, so an Expo Go
  update can stop the app opening on the iPhone. An SDK upgrade is its own
  task (not part of any phase here). Until decided: write code compatible with
  SDK 54, check the v56 docs for anything we touch so we do not add APIs that
  will break on upgrade.
- **R2 — Monolith.** `AppV5.tsx` is 4.8k lines. Building the lesson engine
  inside it would make it unmanageable. New features go into new modules; the
  monolith only gets a thin hook-in. No broad refactor of existing screens.
- **R3 — Lesson ↔ flashcard double counting.** Lessons currently update card
  scheduling. The new engine must decide what (if anything) feeds SRS
  (decision D1).
- **R4 — Sync shape.** Sync is whole-document last-write-wins. Putting lesson
  history / learner model into the `library` document would bloat every sync
  and couple unrelated conflicts. New data belongs in separate documents
  (additive column(s) on `user_state`).
- **R5 — Latency.** One full-lesson generation with a mid-size model may take
  15–40 s. Mitigation: generate the next lesson in the background after the
  current one ends, cache generated lessons, show stage 1 (warm-up, built
  locally from cards) while content generates.
- **R6 — Cost.** A lesson = 1 generation + several evaluation calls + ~4–8
  tutor turns. Owner is exempt; for others the flat per-call reservation
  limits lessons per month. Batch evaluations where possible; evaluate locally
  first. Revisit in Phase 6.
- **R7 — Linguistic accuracy.** AI-generated Greek can be wrong. Deterministic
  validation catches structure, not grammar. Keep a "report a problem" path
  and the existing "count my answer as correct" override.
- **R8 — Pronunciation.** Feedback is transcript-based; must not be presented
  as phoneme-level assessment (already noted in the audit).
- **R9 — TTS model deprecation** (from the audit) — affects Phase 4 listening.
- **R10 — Edge Function deploy.** New functions must be deployed with the
  Supabase CLI (`DEPLOYMENT.md`); the app must degrade gracefully when a
  function is not deployed or AI is unavailable (offline lesson fallback).

---

## 4. Architecture proposal

Keep the learning logic in the client as **pure, tested TypeScript**; use the
LLM only to *generate content* and *judge free-form answers*.

```
src/tutor/
  types.ts            Lesson, Stage, Exercise (discriminated union), Attempt, ErrorRecord
  curriculum/         Per-language data, not code: goals (can-do), grammar topics, CEFR level
    greek.ts          A1–A2 first; other languages fall back to generic goals
    generic.ts
  planner.ts          Pure: picks goal, target words (70/20/10), grammar point, exercise mix
  validator.ts        Pure: schema/shape, MCQ answer ∈ options, word-order tokens,
                      cloze blank present, known-word coverage estimate, length limits
  evaluator.ts        Local first (normalise, typo distance, alternatives) → AI fallback
  store.ts            AsyncStorage: cached lessons, in-progress state (resume), history, errors
  (Phase 2) learnerModel.ts, difficulty.ts
src/tutor/ui/
  LessonFlow.tsx      Stage router + progress bar + pause/resume/skip
  stages/*.tsx        Warmup, Input, Focus, Practice, Task, Summary
  exercises/*.tsx     One component per exercise type
supabase/functions/
  generate-lesson/    Planner brief in → lesson JSON out (strict json_schema)
  evaluate-answer/    Generalised evaluator: verdict category + feedback (batchable)
  tutor-turn/         One turn of the real-life task conversation (+ end-of-task feedback)
```

Why this split: the brief's Learner Model / Curriculum Manager / Lesson
Planner / Validator / Assessment components all become pure modules that can
be unit-tested with the existing Node test runner, while the LLM sees a small,
explicit brief. It also keeps each Edge Function single-purpose like the
existing ones.

### Suggested improvements over the brief

1. **Gloss from generation, not per tap.** Have `generate-lesson` return a
   glossary (surface form → lemma, translation, short note) for the input
   text. Tap-to-translate then costs zero extra calls and works offline.
2. **Warm-up built locally.** Stage 1 is assembled from existing cards
   (weak + topic-relevant) without AI, so the lesson starts instantly while
   stages 2–6 generate.
3. **Pre-generate the next lesson** after a lesson finishes, so "Start
   today's lesson" is usually instant.
4. **One evaluator, exercise-aware policy.** A single `evaluate-answer` with
   an `exerciseType` / `strictness` field implements the brief's rule that a
   spelling slip in conversation ≠ a spelling slip in dictation. Verdict
   categories: `correct`, `correct_alternative`, `minor_spelling`,
   `grammar_error`, `wrong_word`, `unnatural`, `incorrect`.
5. **Curriculum as data.** Grammar topics and can-do goals are per-language
   data files keyed by CEFR level, so nothing is hard-coded to Greek.
6. **Ship the tutor-turn function in Phase 1** (needed for Stage 5); Phase 4's
   free AI chat then reuses it instead of building a second chat stack.

Trade-off: more client-side code than "ask the LLM for a whole lesson", but
lessons become predictable, cheaper, testable and connected to history, which
is exactly what the brief requires (§10 of the brief).

---

## 5. Requirements summary (from the brief)

Goals: real language ability **and** daily enjoyment, equal weight. Principles:
spaced repetition, active recall, comprehensible input, TBLT, adaptivity,
context, corrective feedback, Nation's four strands (25% each over time,
including flashcard time), CEFR A1–C2. Primary learner: the owner, learning
Greek; design for many users/languages.

Lesson (default ~20 min; later 5 / 15–20 / 30): Warm-up 2′ · Comprehensible
input 3′ (mostly known words, tap-to-gloss, hidden full translation,
comprehension questions) · Language focus 4′ · Active practice 4′ (graded,
recall over recognition, hint/retry before reveal) · Real-life task 5′ (AI
conversation, correct only meaning-blocking or target-related errors) ·
Summary 2′ (learned, used well, key mistakes, improvements, next-lesson
suggestion, add new words).

Learner model: profile; skills (reading, listening, speaking, writing,
grammar, vocabulary, fluency); per-language grammar topics; per-word knowledge
types (recognition, recall, listening recognition, contextual usage, active
usage); error log; "not yet assessed" ≠ low score. Adaptive mix 70/20/10;
difficulty thresholds >90 / 75–90 / 60–75 / <60 per skill & topic, never from
one answer or one lesson. Progress tab with can-do map statuses (Not started,
Learning, Practicing, Achieved, Needs review). UX: clean, one main action,
pause/resume, skip, no punishment, gamification serves learning. Store data
for future effectiveness metrics.

---

## 6. Phased implementation plan (adapted to this codebase)

### Phase 1 — Lesson engine MVP (implemented; report in §8)

Goal: one high-quality 6-stage lesson, end to end, for the selected language
and deck.

1. `src/tutor/types.ts`, `curriculum/greek.ts` + `generic.ts` (a dozen A1–A2
   can-do goals with grammar points), `planner.ts` (goal, target words from
   the active deck with weak words via `cardStrength`, exercise mix).
2. Edge Function `generate-lesson` (strict schema: objective, input text or
   dialogue + glossary + hidden translation + comprehension Qs, grammar
   explanation in the mother tongue, 6–10 exercises of ≥4 types, task brief,
   new-word suggestions). Edge Function `evaluate-answer` (categories above,
   batchable). Edge Function `tutor-turn` (role-play turn + final feedback).
   All three follow the existing auth/spend pattern.
3. `validator.ts` (deterministic checks; invalid lesson → one regeneration or
   drop the faulty exercise) and `evaluator.ts` (local first, AI fallback,
   hint → retry → reveal).
4. `store.ts`: new AsyncStorage key `language-learning/tutor/v1` holding
   cached lessons, the in-progress lesson (resume after closing the app),
   lesson history (score, duration, hints, errors). **Local only in Phase 1**
   unless decided otherwise (D4).
5. UI: `LessonFlow` + stage and exercise components, progress bar, pause,
   skip activity. The Lesson tab shows "Today's lesson" (start / resume) and
   keeps the existing translation quiz as **Quick quiz** — nothing removed.
6. Summary screen: what was learned, mistakes with corrections, add suggested
   words to the active deck (reuses card shape), next-lesson suggestion.
   Records XP/daily progress through `recordActivity`.
7. Offline / AI-unavailable fallback: warm-up + Quick quiz remain usable.
8. Tests: planner, validator, evaluator (typo/alternatives/policy), store
   (resume, corrupt data), plus the full existing suite. Manual check on web
   (phone + desktop widths) and iPhone via Expo Go.

Files touched outside `src/tutor/`: `src/AppV5.tsx` (Lesson tab hook-in only),
`src/lib/aiFunctions.ts` (three client wrappers), `package.json` test script.
No DB migration in Phase 1.

### Phase 2 — Learner model & adaptivity

Learner profile (level, goals, interests, daily time); skill and grammar-topic
estimates with evidence counts ("not assessed" state); per-word knowledge
types derived from flashcards + lesson evidence; persistent error log;
difficulty controller (per skill/topic, windowed, thresholds from the brief);
70/20/10 mix in the planner; forgotten-material reinforcement. **Additive
migration**: new `tutor jsonb` + `tutor_updated_at` columns on `user_state`
and a third synced document, with backup and rollback notes.

### Phase 3 — Progress tab & navigation

Replace Add with Progress **after** moving the manual add-card form to a sheet
reachable from Today (the existing "Add cards" button) and from the deck
browser. Progress shows estimated level, skills, grammar topics, word counts
by knowledge type, frequent mistakes, lesson history, trends, can-do map.
Today gains "Today's lesson" card, daily goal covering cards + lessons without
double counting, next-best-action.

### Phase 4 — Audio & AI tutor

Listening exercises and dictation (TTS already exists; resolve model
deprecation first), speech-to-text answers, free AI chat in the AI tab built
on `tutor-turn`, topic role-plays, level-adapted conversation, post-chat
feedback, "add word from chat". Evaluate costs and Greek support before
anything voice-realtime.

### Phase 5 — Curriculum & personalisation

Full CEFR curriculum per language, placement test, periodic progress tests,
interests and goals editing, long-term plans, more languages.

### Phase 6 — Multi-user readiness

Budget model for multi-call lessons, profile management, privacy review,
performance, feedback collection, effectiveness metrics.

---

## 7. Decisions (D1–D6 approved as recommended on 2026-11-30)

- **D1 — Do lessons update flashcard scheduling?** Recommendation: only the
  warm-up recall items update SRS (good/again, as today); everything else is
  recorded as lesson evidence and feeds the learner model in Phase 2. Avoids
  double counting while keeping the cards honest.
- **D2 — Language of explanations and feedback.** Recommendation: grammar
  explanations and feedback in the mother tongue (Hebrew), app chrome stays
  English as today.
- **D3 — Keep the current translation quiz?** Recommendation: yes, as
  "Quick quiz" inside the Lesson tab (it is also the offline fallback).
- **D4 — Sync lesson data in Phase 1?** Recommendation: local only in Phase 1;
  add the synced document in Phase 2 together with the learner model (one
  migration instead of two).
- **D5 — Starting level for Greek.** Self-declared for now (A1 / A2 / B1);
  placement test comes in Phase 5.
- **D6 — Expo SDK.** Stay on SDK 54 during Phase 1; schedule an SDK upgrade
  as a separate task.

---

## 8. Phase 1 report (2026-11-30)

### What was built

A six-stage guided lesson in the Lesson tab, built around one can-do goal and
the words of the active deck:

1. **Warm-up** (local, instant): up to 5 recall items from the deck, weak
   words first, alternating recognition and recall. Only this stage updates
   flashcard scheduling (D1): first-try success = `good`, success after a
   retry or hint = `hard`, failure or reveal = `again`.
2. **Reading**: AI dialogue or story with tap-a-word gloss (glossary returned
   by the generator, deck words as fallback, no per-tap API calls), per-line
   translation reveal, per-line audio (existing TTS and cache), then 2-3
   comprehension questions.
3. **Language focus**: one grammar point, short explanation in Hebrew,
   examples with listen and reveal.
4. **Practice**: 6-10 exercises, easy to hard: multiple choice, cloze,
   conjugation, word order (tap tiles), translation, error correction. A wrong
   answer gives "try again" plus a hint; a second miss shows the answer and
   explanation. "I don't know" and "my answer was right, count it" are always
   available.
5. **Real-life task**: AI role-play (the tutor corrects only errors that block
   meaning or relate to the goal) or a short writing task, then structured
   feedback (achieved / partly / not yet, criteria, used well, corrections).
6. **Summary**: on-your-own vs with-help score, minutes, strengths, main
   mistakes, next-step recommendation (the brief's thresholds; it never changes
   the level), new words to add to the deck (checkboxes), difficulty and
   enjoyment rating. Finishing records history, XP and daily progress.

Also: a lesson overview with the suggested goal, level (A1/A2/B1,
self-declared), goal picker, resume card, "drop it and start a new lesson",
and recent lessons. **Quick quiz** keeps the old translation quiz (D3).
Pause and skip-stage controls. Resume after leaving the tab or closing the
app. Content is generated in the background while the warm-up runs.

### Architecture as implemented

| Module | Role (brief §10) |
| --- | --- |
| `src/tutor/curriculum.ts` | Curriculum Manager (data: Greek A1-B1 plus generic) |
| `src/tutor/planner.ts` | Lesson Planner (goal, 70/20/10 words, warm-up) |
| `supabase/functions/generate-lesson` | AI Lesson Generator (strict JSON schema) |
| `src/tutor/validator.ts` | Content Validator (deterministic) |
| `src/tutor/evaluator.ts`, `supabase/functions/evaluate-answer` | Answer evaluation: local first, AI only for open sentences, 7 verdict categories |
| `supabase/functions/tutor-turn` | Role-play turns and task feedback (reusable for the Phase 4 AI chat) |
| `src/tutor/assessment.ts` | Assessment: scoring, recommendation, warm-up grades, error records |
| `src/tutor/state.ts`, `tutorStore.ts`, `generation.ts` | Persistence (AsyncStorage `language-learning/tutor/v1`) and background generation |
| `src/tutor/api.ts` | Client wrappers that coerce responses |
| `src/tutor/ui/*` | Overview, lesson flow, stages, exercise runner, UI kit |
| `supabase/functions/_shared/aiHandler.ts` | Shared auth / budget / refund lifecycle for the new functions |

Data recorded per lesson (for Phase 2 and brief §14): every attempt (verdict
category, tries, hints, reveal, first wrong answer, skill, strand); error
records (type, grammar topic, word, answer, correction, hint used, date);
active minutes (idle gaps excluded); skipped stages; task outcome; rating;
completed vs abandoned.

### Files changed

- New: `src/tutor/**`, `supabase/functions/generate-lesson`, `evaluate-answer`,
  `tutor-turn`, `supabase/functions/_shared/aiHandler.ts`, `tests/tutor.test.mts`.
- Modified: `src/AppV5.tsx` (Lesson tab setup panel replaced by the tutor
  screen; two callbacks for warm-up grades and new words; Today's "Start a
  lesson" now opens the Lesson tab instead of starting the quiz directly),
  `src/lib/aiFunctions.ts` (exports `invokeFunction`),
  `supabase/functions/_shared/openai.ts` (optional timeout parameter, default
  unchanged), `supabase/config.toml` (3 functions, JWT verified),
  `package.json` (test script), `DEPLOYMENT.md` (deploy commands).
- No database migration. No new dependencies. Flashcard engine untouched.

### Tests

- `npm run test:learning`: **112/112 pass** (74 existing plus 38 new: planner
  mix and fallbacks, goal choice, curriculum levels, validator rules, accent /
  typo / conjugation policy, offline evaluation, scoring thresholds, warm-up
  grades, error collection including first-try mistakes, active time, state
  resume / pruning / corrupt-data hydration).
- `npx tsc --noEmit`: pass. Edge Functions type-checked against a Deno shim: pass.
- Manual run of the web build at desktop and 375 px phone width. The new
  functions are not deployed yet, so a realistic validated Greek lesson was
  injected into local storage. Covered: every stage, retry / hint / reveal,
  accent leniency, strict conjugation, tap-to-gloss, resume after reload,
  warm-up grades reaching card scheduling, a new word added to the deck,
  history / XP / daily goal, error states for generation and chat, and a Quick
  quiz regression check. One bug was found and fixed: Greek sentences ending in
  a Hebrew gloss were laid out right-to-left.

### Not yet verified

- Real AI output: the three Edge Functions were deployed on 2026-11-30 and
  reject unauthenticated calls (401, checked), but no signed-in lesson has run
  yet, so generation latency and Greek quality are unmeasured.
- iPhone via Expo Go (only the web build was exercised).

### How to try it

1. (Done 2026-11-30) The three functions are deployed (`DEPLOYMENT.md` §1.4).
2. Run the app, choose the Greek deck, open **Lesson**, pick a level and goal,
   then **Start lesson**. Try pausing mid-lesson, switching tabs and resuming.
3. Try wrong answers, hints, "I don't know", "count it", skipping a stage;
   check the summary and the word added to the deck.

### Known limitations

- Lesson data is stored on the device only (D4), and is not in backup or sync yet.
- Leaving the Lesson tab returns to the overview (one tap to resume).
- The curriculum covers A1-B1 goals only; interests are not used yet (Phase 5).
- Content quality depends on the model. Validation catches structure, not
  grammar; the learner can override any verdict.
- A lesson costs roughly 1 generation, a few answer checks and 4-8 tutor
  turns. The owner is budget-exempt; other users' monthly budget would limit
  them (Phase 6).
- Lesson length is fixed at about 20 minutes (5 and 30 minute variants later).

### Suggested next step (Phase 2)

A learner model built from the recorded attempts and errors: per-skill and
per-grammar-topic estimates with an explicit "not assessed" state, word
knowledge types, a difficulty controller, a planner that uses weak grammar
topics and forgotten words, and the additive `user_state` migration that syncs
lesson data.

### Feedback round 1 (2026-12-02)

Reported after the first real lesson, and what changed:

| Report | Cause | Fix |
| --- | --- | --- |
| Error-correction feedback partly in Greek ("Το σωστό άρθρο είναι «έναν».") | The generator wrote an exercise explanation in the target language; the prompt rule was not enforced. | Prompts now require mother-tongue text and terminology. `validator.ts` blanks any guidance written mostly in the learning language's alphabet and rejects a lesson whose grammar explanation or task is not in Hebrew. The same guard runs on screen, so lessons saved earlier are fixed too. |
| Answering in the wrong language | An answer in Hebrew used up a try and an AI call. | Answers typed in the wrong alphabet get "Write your answer in Greek" and no try is spent. |
| Role-play "not working quite right" (details unknown) | Two weak points found: 30 s server timeout for a tutor turn (reasoning models can exceed it), and the model could end the role-play after one exchange. | Timeouts 55 s per turn / 75 s for feedback (client 60 / 80 s). The tutor cannot close before 3 learner turns, enforced on both sides; the closed state is saved with the chat. **Needs confirmation from the user.** |
| Correct multiple-choice option always first | Generators list it first. | Options are shown in a shuffle seeded by the item (stable on resume, uniform across items; also fixes saved lessons). Prompt asks for random placement. |
| Hint after the first mistake made the question too easy | Hints like "start with Θα ήθελα", and AI feedback that named the correction before the retry. | Hints containing any answer word (any inflection) are dropped. After a first mistake only a pointer is shown (a new AI `nudge` field saying where to look, checked to not contain the answer, or a generic pointer by error type); the full correction waits for the reveal. |
| Keyboard should switch to the answer's language | Not possible for an app inside Expo Go: iOS and Android don't let it choose the keyboard. | The web build sets `lang` on answer fields (Greek or Hebrew per exercise), which some browser keyboards honour. A native solution needs a development build with a small native module (iOS `textInputMode`, Android `imeHintLocales`) and leaving Expo Go — a separate decision. |

Tests: 119/119 (7 new). Typecheck and Edge Function typecheck pass. Checked in the
web build with a saved lesson containing the original problems.

### Feedback round 2 (2026-12-02)

| Report | Cause | Fix |
| --- | --- | --- |
| Right answer still first | The shuffle is uniform (measured: ~33/38/30% per position over 240 realistic items); the device most likely ran a build from before it. | A build stamp ("Lessons 2026-12-02 · phase 2") at the bottom of the Lesson overview shows which version is running. Generator now writes 4 options. |
| Clue after a mistake still too easy | Hints quoting the start of the answer ("starts with ν") passed the check; with 3 options a wrong pick left a 50/50. | `revealsAnswer` also catches quoted answer fragments; multiple choice offers a second try only if 3+ options remain; prompts forbid letters, length, sound or translation of the missing word. |
| Phone keyboard not in the answer's language | Not possible for an app in Expo Go or a browser. | Decision (user): **in-app Greek keyboard** (`src/tutor/keyboard.ts`, `ui/TargetTextInput.tsx`): Greek layout with accent and diaeresis dead keys, shown for Greek answers and the role-play; the system keyboard stays closed (`inputMode="none"`, `showSoftInputOnFocus`). Default on for phones/touch, off with a mouse; "Use my phone keyboard" switches back and is remembered. |

---

## 9. Phase 2 report (2026-12-02)

### What was built

- **Evidence per lesson** (`assessment.ts` `collectEvidence`): every answered
  item becomes a record — skill, grammar topic, word, knowledge kind
  (recognition / recall / use in context / active use), score 1 / 0.5 / 0.
  Target words used unprompted in the role-play or writing task count as
  active use. Stored in the lesson history; entries from before Phase 2 add
  no evidence (nothing is back-filled).
- **Learner model** (`learnerModel.ts`, pure): recency-weighted success per
  skill (reading, listening, speaking, writing, grammar, vocabulary, fluency),
  per grammar topic (labels from the curriculum, not hard-coded), per word and
  knowledge kind, plus recent distinct mistakes and lessons per level. Fewer
  than 4 answers = **not assessed** (no invented scores). Trend once there
  are 8+ answers.
- **Difficulty controller** (`controlFor`): the brief's thresholds (>90 raise,
  75–90 keep, 60–75 reinforce, <60 ease) per area, only with 8+ answers across
  2+ lessons. Drives the lesson **support level** (more / standard / stretch),
  which changes text length, exercise mix and count. Level-up is only ever a
  suggestion (3+ lessons at the level and consistently strong).
- **Adaptive planner**: revisits a weak grammar topic through a goal that uses
  it (never two reviews in a row, so new material keeps coming); words missed
  in recent lessons are reinforced even if their flashcard looks fine; recent
  target-language mistakes are sent to the generator to recycle with new
  sentences. The planner explains itself ("Revisiting …: about 39% right on
  your own so far").
- **Learner profile** on the Lesson overview: per-skill status ("Not assessed
  yet" where true), grammar to work on, level-up suggestion with a button.
  The full Progress tab is Phase 3.
- **Sync of lesson data** (`tutorSync.ts`, migration
  `20261202000000_user_state_tutor.sql`): additive `user_state.tutor` +
  `tutor_updated_at` columns. Merged lesson by lesson (`mergeTutorStates`):
  history and lessons union, completed beats abandoned, completion is sticky,
  newest level choice wins. Finished lessons upload without their content.
  Without the migration, sync quietly disables itself and everything works
  locally as before.

### Files

- New: `src/tutor/learnerModel.ts`, `tutorSync.ts`, `keyboard.ts`, `version.ts`,
  `ui/LearnerProfile.tsx`, `ui/TargetTextInput.tsx`,
  `supabase/migrations/20261202000000_user_state_tutor.sql`, `tests/learner.test.mts`.
- Modified: `types.ts`, `assessment.ts`, `planner.ts`, `state.ts`,
  `tutorStore.ts`, `language.ts`, `api.ts`, `ui/TutorLessonScreen.tsx`,
  `ui/ExerciseRunner.tsx`, `ui/Stages.tsx`, `src/AppV5.tsx` (one line:
  `useTutorSync`), `src/lib/supabase.ts` (column types),
  `supabase/functions/generate-lesson` (adaptive brief), `package.json`.
- Flashcard engine untouched. No new dependencies.

### Tests

- `npm run test:learning`: **142/142** (17 new learner-model tests: mastery and
  "not assessed", recency, controller needing several lessons, thresholds,
  model per skill/topic/word, legacy entries, recent errors, support and
  level-up, adaptive goal choice and no back-to-back reviews, plan brief,
  evidence kinds, sync merge in both orders, sticky completion, level merge,
  upload stripping).
- `tsc --noEmit` and the Edge Function typecheck pass.
- Browser (web build) with an injected two-lesson history: overview suggested
  the café goal to revisit θέλω (39%), profile showed only assessed skills,
  started lesson carried focus/recycled mistake/reinforced word; Greek
  keyboard typed "γεια σου", field had `inputmode=none`, `lang=el`.

### Needs the user

- Apply the migration (sync stays off until then) and redeploy
  `generate-lesson` and `evaluate-answer` (4 options, stricter hints,
  adaptive brief). Steps in `DEPLOYMENT.md` §1.4 (migration via the SQL
  Editor, not `db push`: earlier migrations were applied by hand).
- Not verified: real AI lesson with the adaptive brief, the in-app keyboard on
  a physical phone (iOS Safari and Expo Go), sync between two real devices.

### Known limitations

- The model is a weighted average, not Bayesian Knowledge Tracing (deferred, as
  the brief suggests). Listening and speaking stay "not assessed" until
  Phase 4 audio exercises.
- Flashcard reviews feed word knowledge only through the card's strength, not
  as separate recognition/recall evidence (the card stores one counter).
- Only a Greek in-app layout exists; other languages use the system keyboard.

### Feedback round 3 (2026-12-03)

| Request | What changed |
| --- | --- |
| On a computer, the app keyboard should work with the computer keyboard | Physical keys type the learning language by **position** (`KeyboardEvent.code`), whatever layout the computer is set to: the A key gives α / ش / ф. Greek `;` is the accent and `Shift+;` the diaeresis, as on a Greek keyboard. Shortcuts, Enter, arrows and a computer that already types that alphabet pass through. On-screen keys show the computer key in a corner. The app keyboard is now on by default on computers too; answers in the mother tongue keep the normal keyboard. Fast typing is handled (keyboard state in refs). |
| Keyboards for more languages | `src/tutor/languages.ts` registry: Greek, Levantine Arabic, Spanish, French, Italian, German, Portuguese, Turkish, Russian, English, Hebrew — each with an in-app layout (`keyboard.ts`): standard Greek, Arabic, Russian ЙЦУКЕН and Hebrew layouts; Latin languages get QWERTY plus a row of their accented letters. |
| Only those languages can be learned | "Add a language" in Manage library is now a list of the supported languages (free-text names removed). Existing folders, whatever their name, keep working (matched by alias). |
| Fill-in-the-blank should be a choice of words whose distractors make no sense; conjugation unchanged | Cloze is answered by choosing among 4 words. The generator is told distractors must clearly not fit (no synonyms, no other forms). Lessons saved earlier get distractors from the lesson's words, never other forms of the answer. Conjugation stays typed. |
| (Found while testing) Right answer still often first | Options are now **arranged**, not just shuffled: the answer's position rotates from question to question (never the same slot twice in a row, every slot used), from a lesson-specific start. |
| Practise all "needs work" and "learning" words from all decks at once | Quick review has a second mode, "Needs work + learning · all decks", building one weighted round across every deck of the language. Grading, editing and deleting update the card in its own deck. |
| Split cards holding several forms of one adjective | `src/lib/cardForms.ts` detects `καλός/καλή/καλό`, `ο καλός, η καλή, το καλό`, `καλός, -ή, -ό`, `όμορφος -η -ο`, `καλός (-ή, -ό)` (also Arabic and Latin-language forms) and leaves phrases and unrelated words alone. "All cards" shows "Review and split": a preview, then one card per form. Each new card keeps the original's progress; the example stays on the form it uses; translations are matched form by form, with gender labels (זכר/נקבה/סתמי) when forms would otherwise share a translation. |

Tests: 157/157 (keyboards for every language, physical-key mapping incl. missing key codes, Turkish/Arabic casing, cloze options and fallback, answer rotation, 9 card-splitting tests). Checked in the web build with an injected library and lesson. Needs a redeploy of `generate-lesson` (4-word cloze options) to take effect for new lessons.

## 10. Phase 3 report (2026-12-04)

### What was built

- **Progress tab** (replaces the Add tab in the navigation):
  - Working level with abilities achieved per CEFR level (marked as an
    internal estimate, not a certificate).
  - **Can-do map** for the curriculum with the brief's statuses. *Achieved*
    needs the real-life task done independently: one task achieved with
    ≥75% of answers on one's own, or achieved in two lessons. Finishing a
    lesson alone is never enough. *Needs review* after 30 days without
    showing it again, or when a grammar topic it relies on has become weak.
    Each row says why it has its status.
  - Skills and grammar topics from the learner model, with trend arrows;
    "Not assessed yet" below four answers.
  - Words: in your decks / you recognise / you recall / used on your own.
    Each word counted once across cards and lessons, levels nested (no double
    counting).
  - Last 8 weeks: practice per week (cards and lesson answers) as a
    single-series bar chart, with lesson independence as a separate text row
    (no second axis).
  - Frequent mistakes grouped by grammar topic or error kind, with the latest
    example. Lesson history.
- **Add card stays available**: the same form, opened from Today's "Add
  cards", from the deck's card list ("Add a card to this deck"), with a
  "Back to Today" link. Nothing was removed.
- **Today**: one clear next step with a fixed priority (add first words →
  finish an unfinished lesson → review due cards → today's lesson →
  strengthen weak words → done for today). Review steps scroll to Quick review
  and pick the right mode. "Today's lesson" stays one tap away. The daily goal
  now says that card reviews and lesson answers both count, each once.
- Small fixes found while testing: the Today title no longer runs under the XP
  badge on narrow phones; the cross-deck review chip has a shorter label that
  fits.

### Files

- New: `src/tutor/progress.ts` (pure rules), `src/tutor/ui/ProgressScreen.tsx`,
  `tests/progress.test.mts`.
- Modified: `src/AppV5.tsx` (navigation, Today next step, add-card back link and
  entry points, Progress screen hook-in), `src/tutor/version.ts`, `package.json`.
- No data, schema or AI-function changes.

### Tests

- `npm run test:learning`: **166/166** (9 new: can-do statuses including
  needs-review by time and by weakened grammar, level coverage, vocabulary
  counting without duplicates, mistake grouping, weekly trend, next-step
  priority).
- `tsc --noEmit` passes. Web build exercised at desktop and 375 px with an
  injected three-lesson history: every Progress section, Today's next step and
  its scroll, the add-card screen and its back link.

### Known limitations

- Trends start from what is recorded: lessons before Phase 2 have no evidence,
  and older flashcard days only have totals.
- The can-do map shows the curriculum's goals (A1–B1); B2+ comes with Phase 5.
- No placement test yet; the working level is still self-declared (Phase 5).

## 11. Phase 4 — part 1: the lesson ends with a story (2026-12-08)

User feedback: the AI role-play at the end of a lesson did not work well. It
was replaced by a short story connected to the lesson.

### What changed

- The generator writes a **story** instead of a task: 8–12 short sentences
  (≤ 900 characters, so the whole story can be voiced in one go), a different
  episode from the reading text, using the lesson's target words and grammar,
  with line translations, a glossary and 3 comprehension questions.
- Stage 5 ("Story"): a "Listen to the whole story" button, per-line listening,
  tap-a-word glosses, hidden line translations. The text starts hidden so the
  learner can **listen first**; questions answered without having shown the
  text are recorded as **listening** evidence (the Listening skill was always
  "not assessed" before), otherwise as reading. Progress remembers whether the
  text was shown. "Listen to the story again" stays available during the
  questions.
- Answer positions rotate per item series (reading questions, practice, story
  questions).
- The lesson's closing result (`taskOverall`) now comes from the story
  questions: all right on one's own = achieved, at least half right = partly.
  The can-do map and its texts were updated accordingly.
- Lessons generated before the change keep their conversation task: `task` is
  now optional and the old stage still runs for them. The validator accepts a
  lesson with either a story or a task.

### Files

`supabase/functions/generate-lesson/index.ts` (story schema and prompt),
`src/tutor/types.ts`, `validator.ts`, `assessment.ts` (`storyOverall`),
`api.ts`, `progress.ts`, `ui/LessonFlow.tsx`, `ui/Stages.tsx` (story mode of the
reading view), `ui/ExerciseRunner.tsx`, `ui/TutorLessonScreen.tsx`,
`ui/ProgressScreen.tsx`, `version.ts`, `tests/tutor.test.mts`.

### Tests

171/171 (5 new: story validation, too-short/no-question stories rejected, the
voice-length cap, mother-tongue guard on story guidance, story result). Typecheck
and Edge Function typecheck pass. Web build checked with an injected story
lesson: listen-first flow, "by ear" questions recorded as listening, show text,
tap-to-gloss.

### Deployment order (important)

Merge the app **before** redeploying `generate-lesson`. An app from before this
change cannot open a lesson that has a story and no task, so the new function
must not reach an old app.

## 11b. Phase 4 — part 2: library by level, error correction as a choice (2026-12-09)

Requested by the user after trying the story lessons.

### What changed

- **Error correction is a choice.** The learner picks the corrected sentence
  from 4 versions instead of typing it. The generator must write one
  realistic mistake in one word (wrong ending, article, case or form), and the
  validator rejects a "mistake" that is really a different sentence
  (`isRealisticMistake`; the reported case "πιος" vs "από εδώ" is a test).
  Lessons made earlier keep the typed answer.
- **Decks belong to a CEFR level.** `Deck.level` is optional and additive:
  decks without it show as "Not sorted", older app versions keep the field
  untouched. Today shows the library level first (A1 … C2 tiles with deck
  count, words and mastery), then the decks of the opened level.
- **New decks are made inside a level**: suggested topics per level (A1 food
  & drink, professions, places, clothing…; A2 weather, feelings…), an empty
  deck, or "AI: 20 words" at that level (`generate-themed-deck` with `level`).
  Cards can still be added to any deck afterwards.
- **Organize into levels** (for the existing library): the AI
  (`organize-cards`, batches of 60) gives each card a level and theme;
  `planReorganization` regroups the not-yet-levelled decks into decks of at
  most 20, topping up an existing deck of the same theme first and merging
  themes with fewer than 3 words into "More A1 words". Cards keep their ids
  and review history; old deck ids are reused so lessons in progress stay
  attached. A preview is shown first; applying saves a backup
  (`language-learning/library/before-levels/v1`) and an **Undo** restores the
  old decks with the cards' current progress. Cards the AI skips stay in
  "Not sorted"; nothing is ever dropped.
- Lesson grades now find cards by id in any deck, and lesson words fall back
  to the selected deck if the lesson's deck is gone.
- Manage library: the selected deck's level can be changed; the old AI deck
  builder (decks without a level) was replaced by the level view.

### Files

`src/lib/deckLevels.ts` (new), `src/ui/LevelLibrary.tsx` (new),
`supabase/functions/organize-cards/` (new), `src/AppV5.tsx`,
`src/lib/aiFunctions.ts`, `src/tutor/validator.ts`,
`src/tutor/ui/ExerciseRunner.tsx`, `supabase/functions/generate-lesson/`,
`supabase/functions/generate-themed-deck/`, `supabase/config.toml`.

### Tests

178/178 (`tests/deckLevels.test.mts` new: grouping, suggestions, plan keeps
every card once with history, 20-card limit, top-up, id reuse, undo). Checked
in the browser with a stand-in AI reply: organize → preview → apply → undo,
creating an empty level deck, phone (375px) and desktop layouts. Not checked:
a real `organize-cards` call (needs deploy + sign-in) and an error-correction
choice in a real lesson.

## 11c. Phase 4 — part 3: clearer corrections, stories by level, word lookup (2026-12-11)

User feedback after a real lesson: the grammar focus works well; an error
correction ("Φέρε το, παρακαλώ" with four similar options) could not be
decided; the story was too short; tapping a story word often gave no meaning.

### What changed

- **Error correction has context.** While answering, the card says one word
  is wrong and shows the intended meaning (`translation`). The generator must
  make that meaning precise enough to decide every option (who is addressed,
  singular/plural, polite/familiar, gender, what "it" is) and name the kind of
  word with the mistake in the instruction. The wrong sentence is no longer
  read aloud before answering.
- **Story length by level** (as the learner asked): A1 5-10 sentences; A2 one
  paragraph (~90-130 words); B1/B2 two paragraphs (~160-280 words); C1/C2 a
  short essay of 3-4 paragraphs (~280-420 words). Story lines carry
  `paragraph` breaks; from A2 up the story reads as paragraphs, each with its
  own listen and translation buttons (A1 keeps one sentence a line). Limits:
  40 lines / 3,600 characters (was 14 / 1,100, which also cut stories short);
  `synthesize-speech` now accepts 4,000 characters so the whole story plays.
- **Tapping a word works far more often.** Glossaries now cover every word at
  A1-A2 (small words included) and every but the most frequent words from B1;
  expressions are also listed word by word. The new `src/tutor/gloss.ts`
  lookup tries the exact form, a word inside an expression, the lemma, and
  finally another form of the same word (νερού → νερό, shown as "a form
  of …"), across the glossary and the lesson's deck words. Existing lessons
  benefit from the smarter lookup too.

### Tests

184/184 (`tests/gloss.test.mts` new; story paragraph and length limits).
Checked in the browser with a lesson built by the real planner and validator:
error-correction context, A2 story in two paragraphs, paragraph translation,
tapping an inflected word. Not checked: a lesson freshly written by the AI
with the new rules (needs the functions deployed).

### Still to do in Phase 4

Dictation, listening exercises in practice, speaking practice with
speech-to-text (with honest limits on pronunciation feedback), a free AI tutor
chat in the AI tab, and the TTS model check flagged in the July audit.

---

## 12. Change history

| Date | Phase | Change |
| --- | --- | --- |
| 2026-11-30 | 0 | Project analysed; this plan created. No code changed. Test baseline 74/74. Restore point: tag `phase-0-baseline`. |
| 2026-11-30 | 1 | Guided lesson engine (6 stages), 3 Edge Functions, local lesson store, 38 new tests (112/112). Functions deployed to Supabase the same day. |
| 2026-12-02 | 1 | Feedback round 1: mother-tongue guidance, wrong-language answers, non-revealing hints and retry pointers, shuffled options, role-play timeouts and minimum length, web keyboard language hint. |
| 2026-12-02 | 1 | Feedback round 2: in-app Greek keyboard, quoted-fragment hint check, no 50/50 retries, 4 options, build stamp. Tag `phase-1-final`. |
| 2026-12-02 | 2 | Learner model, difficulty controller, adaptive planner, learner profile, lesson-data sync (additive migration), 142/142 tests. |
| 2026-12-03 | 2 | Feedback round 3: keyboards for 11 languages with computer-key mapping, supported-language picker, cloze as word choice, rotating answer position, cross-deck weak-word review, splitting multi-form cards. |
| 2026-12-04 | 3 | Progress tab (can-do map, skills, grammar, words, trends, mistakes, history), add-card kept via Today and deck list, Today next step, 166/166 tests. Tag `phase-2-final` before starting. |
| 2026-12-08 | 4 | Lesson ends with a story to listen to and read, with comprehension questions (replaces the role-play); listening evidence. Tag `phase-3-final` before starting. |
| 2026-12-09 | 4 | Library by CEFR level (level → deck), new decks per level (20 AI words), "Organize into levels" with preview, backup and undo; error correction as a choice with a realistic one-word mistake. Tag `phase-4a-final` before starting. |
| 2026-12-11 | 4 | Error corrections show the intended meaning; story length by level with paragraphs; word lookup by form, expression, lemma and stem; voice limit 4,000 characters. Tag `phase-4b-final` before starting. |
