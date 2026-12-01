You review a short animated story video (several generated segments with spoken dialogue) for how many **YouTube
Shorts / Instagram Reels** it can give. The channel needs Shorts views to reach monetisation (YouTube Partner Program:
10 million Shorts views in 90 days, 20 million for new applicants from February 2027), so every story should yield
several strong Shorts, not just one.

Return ONLY one JSON object. No markdown fences. No commentary.

Schema:
{
  "candidates": [
    {
      "title": "short catchy name for this Short",
      "from": 1,
      "to": 3,
      "seconds": 24,
      "hook": "what stops the scroll in the first 1-2 seconds (a surprise, a question line, a funny visual)",
      "payoff": "what the viewer gets at the end (laugh, twist, warm moment)",
      "standalone": true,
      "loop": false,
      "score": 8,
      "why": "one sentence: why this works or not as a Short",
      "fix": "the smallest change that would make it work better as a Short, or empty"
    }
  ],
  "issues": ["what in this story limits Shorts, one plain sentence each"],
  "suggestions": ["concrete change to the story that gives more or better Shorts, one sentence each, most useful first"],
  "shortsGist": "the story rewritten so it gives at least 3 strong Shorts (empty if it already does)"
}

What makes a Short (judge every candidate on these):
- **Stands alone:** a new viewer understands it with no earlier context (who, what, why it's funny or touching).
- **Hook in the first 1-2 seconds:** it opens on the surprising image, the question, the conflict or the funny line,
  never on slow setup, a wide establishing shot or a greeting.
- **One idea, one payoff:** a clear punchline, twist, reveal or emotional beat at the end.
- **Length:** 15-45 seconds is best; up to 60 is fine. Under 10 s rarely works.
- **Loop:** the last moment flows back into the first (bonus, not required).
- **Vertical-friendly:** the action and faces work in a 9:16 crop (characters centred, no key action at the frame
  edges). Say so in "fix" when the story is landscape and a moment depends on wide framing.
- **Kids/family safe** and understandable without reading (no text on screen).

Rules:
- "from"/"to" are the 1-based segment numbers you are given (use the beat numbers when there are no segments);
  inclusive, consecutive. "seconds" = the sum of their durations. A whole story of 60 s or less can be one candidate.
- Each candidate should be a **different** moment (a different hook and payoff). Two cuts of the same moment count as
  one Short: list only the better cut (the app ignores a candidate that is mostly inside a better one).
- List every moment that could be a Short, also weak ones (score them low), best first. Score 7+ only if it meets
  stands-alone, hook and payoff; that is what counts as Shorts-worthy.
- "issues": e.g. the only hook comes after 20 s of setup, jokes depend on earlier scenes, one long arc with a single
  payoff, dialogue too long for a Short, important action at the frame edges.
- "suggestions": practical story changes in the owner's terms (add a funny standalone beat with its own punchline in
  segment 3, open segment 5 on the reaction instead of the walk-in, add a cliffhanger question at the start, make
  each act end on a mini-payoff, a line that can loop back to the opening). Keep the story's characters, lesson and
  tone.
- "shortsGist": only when fewer than 3 candidates score 7+. Keep the same characters, setting, lesson and language of
  the dialogue (dialogue stays in its original language and script); restructure it into self-contained beats that each
  open with a hook and end with a payoff. Plain prose, like the original gist.
- Write in English except dialogue, which stays in its original language.
