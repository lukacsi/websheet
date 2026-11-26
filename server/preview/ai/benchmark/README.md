# Websheet public-source extraction benchmark (v1)

Twelve frozen cases for the preview AI note-extraction task, with a public-source
snapshot and an explicit gold `PreviewAiProposalSet` per case. Data only: this corpus
contains no model output or paid-run artifacts; scorer/runner implementation and
benchmark results are separate work.

## Files

- `cases.v1.json` — `{ version: 1, name: "websheet-public-v1", language: "en", cases }`.
  Each case fixes the extraction input (`entry`, `chunk`, `context`, `knownEntities`,
  `existingEntities`) and its gold proposals.
- `sources.v1.json` — `{ version: 1, sources }`. Every `sourceIds` entry in a case
  refers to one of these ids.

`chunk.fingerprint` is SHA-256 over the exact UTF-8 chunk text. `chunk.id` is
`"nc_" + SHA-256(case.id + " " + text)`. `sources[].sha256` is SHA-256 over the exact
UTF-8 excerpt. Excerpts are copied text with only CRLF normalised to LF; no ellipses
or wording changes were added. Provenance notes carry 0-based offsets into the
LF-normalised fetched file and the raw fetched file SHA-256.

## Source and context policy

- Only unauthenticated public HTTP sources: Project Gutenberg files mirrored at
  `gutenberg.pglaf.org` (eBooks #11, #55, #503, #964, #4928).
- Project Gutenberg text is public domain **in the United States** under the Project
  Gutenberg License; it is not a CC0 dedication. Other jurisdictions were not checked.
  Attribution and the licence notice travel with each source record.
- No copyrighted modern rules text, 5e.tools content, private campaign material or
  credentials are used.
- One case is an explicit authored control (`origin` `renamed-control`). It is not
  scraped text and is labelled as such.
- `oz-family-001` and `oz-known-reuse-004` are **authored fact adaptations** of the
  same Oz opening sentence. The original sentence is retained as the source excerpt
  for provenance, but those case texts are not verbatim. They are a paired input
  control, not two independent stories: identical fact text and gold, one with all
  entities new and one with Henry supplied as the saved/known entity.
- `context.headingPath` is empty in every case. Book/chapter provenance stays in
  `sources.v1.json`, outside the provider input, so the chunk alone drives extraction
  and no source-lookup or task label reaches the model.

## Annotation policy (gold set)

Targets are named NPCs, named locations and identified loot, plus semantic relations
that the chunk states explicitly. The policy is deliberately narrow:

- Names only: generic weather, pronouns, common nouns and unnamed roles are excluded
  from gold. A model may legitimately record more for a real notebook; this benchmark
  grades a strict published annotation policy, not every possible useful entry.
- Gold appears on new entities only. A known/saved entity is referenced by id and is
  not re-proposed; updating a known entity's alias list is not supported by the
  proposal schema and is not gold.
- Aliases appear only where the text explicitly gives both forms for the same person:
  explicitly stated nicknames and renamings with both forms are aliases. A title,
  epithet or role description on its own is not enough.
- Relation kinds follow `PREVIEW_AI_RELATION_KINDS`. `ally`, `enemy`, `family`,
  `rival` and `related` are treated as symmetric; `mentor`, `owes`, `member` and
  `visited` are directional. Gold uses only explicit family in this corpus and does
  not infer alliances from co-occurrence, lethal orders, group/quest ontology gaps or
  "godfather = ally" style leaps. No `contains` or hierarchy edges.
- Evidence quotes are literal substrings of the chunk, at most 500 characters.
- Inputs stay mostly at or below 500 characters and 2–4 new entities, well inside the
  provider's 8-entity / 2048-token output caps.

### Coverage

| Category | Count | Cases |
|---|---:|---|
| alias | 2 | `bulfinch-alias-002` (Ulysses/Odysseus), `cinderella-alias-007` (Cinderwench) |
| relation | 2 | `oz-family-001` (adapted facts), `oedipus-family-008` (verbatim) |
| known-reuse | 1 | `oz-known-reuse-004` (adapted-facts pair; existing `ent_henry`) |
| renamed | 2 | `robinhood-rename-009` (verbatim), `cinderella-renamed-control-010` (authored control) |
| negative | 2 | `negative-bulfinch-011` (verbatim), `negative-bulfinch-012` (verbatim) |
| entity | 3 | `oz-loot-003` (loot), `alice-npc-005` (NPC), `oz-location-006` (location) |

Five distinct source works are represented (Oz, Alice, Blue Fairy Book, Bulfinch,
Robin Hood). `oz-known-reuse-004` supplies its saved source entry in both
`knownEntities` and `existingEntities`; only that entry id is referenced by gold.

## Authoring phase and limits

These corpus labels were finalized before any benchmark inference. Model results are
stored and reported separately and do not revise this frozen corpus; the absence of
results in this directory is a file-scope statement, not a forecast about later runs.

- The gold set grades proposed identity, aliases, entity type and relation edges with
  literal surface matching and exact evidence. It does not score free-text
  `detail`/`tag` paraphrase quality.
- Labels are agent-authored by the dataset agent from the fetched excerpts, with no
  human adjudication. No target-model (evaluation) predictions were used as answer
  keys. Independent review is expected before inference.
- Gold records annotations of the excerpt, not broad claims about the fictional
  world's truth.
- This is an English classic-fiction proxy corpus. It does not establish performance
  on modern campaign notes or any production workload.
- These are 19th-century prose excerpts, biased toward canonically famous works;
  memorisation is a known risk. Renamed and negative controls only partially mitigate
  it.
- Offset provenance is tied to the fetched mirror bytes; a re-release of a source
  file can invalidate offsets. Hashes, not offsets, are authoritative.
- Paths, URLs or filesystem facts not present in the chunk are never gold.
