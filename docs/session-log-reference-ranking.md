# Finding references while writing a session log

The journal is chronological. The manual Outline is a separate view of saved `contains` links. In the current preview, name/alias matches and backlinks are local (`src/utils/notes-analysis`); journal search filters on substrings. None of these use an embedding model. A relevant reference is not necessarily a parent, so a recommendation should not move an entry in the outline.

## Offline smoke comparison · 2026-11-19

Question: given a passage from play, which existing reference card does it mention or describe? Eight hand-written passages (five English, three Hungarian) each had one intended card among the same eight fictional candidates. Inputs included literal names and paraphrases. For example, “The keeper of the historical documents hid the scrolls” targeted an archivist card. No character exports, external requests or provider keys were used in the model comparison.

| Scorer | Intended card first | Intended card in first three |
| --- | ---: | ---: |
| Case-folded word TF–IDF cosine | 4/8 | 6/8 |
| Local BGE-M3 dense cosine | 8/8 | 8/8 |

The lexical scorer used raw token counts and corpus IDF from the cards; the dense scorer used normalized CLS embeddings of the whole short card/passage. Ties spanning the cutoff counted as misses. This is an illustrative retrieval test, not a measurement of session summarization or entity extraction. Every query had a match, the fixtures were authored together, and no real session logs were evaluated.

Next test: compare exact names/aliases, lexical and hybrid ranking on independently labelled session snippets, including ambiguous names and **no useful reference** cases. Measure top-three usefulness and incorrect suggestions on no-match cases. Keep suggestions optional, show the passage beside the reference, and leave all hierarchy changes to the player.
