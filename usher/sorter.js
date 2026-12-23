// Usher's Sorter (Movie Swipe). Pure code (no DOM, no network), shared by the app and tested with node.
//
// Philosophy (owner, Dec 24 2026: "anything that's thrown at it gets answered correctly"; "Build all"):
//   There are endless ways to say things, but only a few things a person can want at a given moment. Until now everything
//   said while a question was on screen counted as its answer ("What does zany mean?" was logged as one and the card moved
//   on). So before anything moves, their words are sorted into one of these:
//     answer  the card's question, answered in their own words
//     wish    something new they want from the film (the core need is read again)
//     ask     a question (a word, a film, a trailer, how this works): Usher answers, the card and the wall stay put
//     odd     a request with several moving parts, or a film they can't be given by nudging the wall: the Thinker works it out
//     skip / back / pick / more / good   a command: the app does it, like the button
//     chat    small talk, thanks, thinking aloud: nothing moves
//   Clear cases are settled here, at once and without a model. `sure: false` means a model should have a look (usher-brain),
//   and this guess is used if it doesn't answer in time.

const FILLER = /^(?:(?:um+|uh+|hmm+|ah+|oh|ok(?:ay)?|so|well|wait|hey|hi|usher|acha|accha|arre|yaar|actually|sorry|but|and|please)[\s,.!…-]+)+/i;
const clean = (s) => String(s || "").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

const BACK = /^(?:(?:can|could) (?:we|you|i) )?(?:go|take (?:me|us)|step|move)? ?back\b(?! (?:in|to the)\b.*\b(?:time|\d))|\b(?:previous|last) question\b|^undo\b|\bundo (?:that|it|my (?:last )?answer)\b|\b(?:change|take back) my (?:last )?answer\b|^(?:peeche|wapas)\b/i;
const SKIP = /^(?:skip|pass|next)(?: (?:this|that|it|one|question|this one|the question|this question|next question))*[.!]*$|\bskip (?:this|that|it|the question)\b|^next question\b/i;
const PICK = /\bjust (?:pick|choose|decide|tell me what to watch)\b|\b(?:you|usher) (?:pick|choose|decide)\b|\b(?:pick|choose|decide) (?:one )?for (?:me|us)\b|^surprise (?:me|us)\b|\btu hi (?:bata|chun)/i;
const ANY = /^(?:it |they |that |the story )?(?:does ?n'?t|doesnt|don'?t|do not|does not) (?:really )?(?:matter|mind|care)\b(?! (?:if|about|for) )|^(?:any|either|both|anything|whatever|neither|none|nothing)(?: (?:one|of (?:them|these|those)|is (?:fine|ok(?:ay)?|good)|works|really))*[.!]*$|^(?:it )?can be (?:anything|any|either|both)\b.{0,12}$|^(?:i )?(?:don'?t|do not) know\b|^(?:i'?m )?not sure\b|^no (?:idea|preference|clue)\b|^idk\b|^(?:i )?(?:have ?n'?t|have not|had not) seen (?:either|any|both|it|this|them|these|those)\b|^kuch bhi\b|^koi bhi\b|^pata nahi/i;
const CHAT = /^(?:thanks?(?: you| a lot| so much)?|thank you(?: so much)?|ok(?:ay)?|cool|nice|great|good|haha+|lol|hmm+|hello|hi|hey|yes|yeah|yep|no|nope|right|sure|alright|got it|i see|shukriya|theek hai|achha|one (?:sec|second|minute|moment)|hold on|wait|let me (?:think|see)|i'?m thinking|sorry|bye)(?: (?:usher|man|yaar|bhai|then|one|please))*[.!…]*$/i;

const TRAILER = /\btrailers?\b|\bteaser\b/i;
// a question that is really a request ("can you show me something funnier?", "how about a thriller", "is there anything newer")
const REQUEST = /^(?:can|could|would|will) (?:you|we|i|it|they) (?:please |just |maybe )?(?:show|find|give|suggest|get|have|try|see|be|make|add|look for|recommend|watch)\b|^(?:do you have|have you got|is there|are there|got) (?:any|some|a|an)\w*\b|^(?:how|what) about\b|^why (?:not|don'?t (?:we|you))\b|^(?:what|which) (?:should|can|do) (?:i|we) watch\b/i;
const QUESTION = /^(?:what(?:'?s| is| are| was| does| do| did| kind| else)?|who(?:'?s)?|whose|when|where(?:'?s)?|why|how|which|is|are|was|were|does|do|did|has|have you|can you (?:tell|explain|say|repeat)|could you (?:tell|explain|say|repeat)|tell me (?:about|more|who|what|why|how|if|when|where)|explain|say (?:that )?again|repeat|meaning of|what'?re)\b|\bmatlab\b|\bkya (?:hai|hota|hoti|h)\b|\bkaun (?:hai|h)\b|\bmeans? what\b|\bwhat (?:does|do) .+ mean\b/i;
// several films, people or conditions to weigh at once, or facts the wall can't be nudged by
const ODD = /\b(?:both|all) (?:me and|of us|my)\b|\b(?:mom|mum|dad|parents?|grand(?:ma|pa|parents)|kids?|son|daughter|wife|husband|girlfriend|boyfriend)\b.{0,60}\band\b.{0,60}\b(?:i|me|like|love|hate)|\bbetween .+ and .+\b|\b(?:mix|cross|blend|combination|mash ?up) (?:of|between)\b|\bmeets\b|\b(?:directed|written) by\b|\bthe (?:guy|girl|man|woman|actor|actress|director) (?:from|who|in|of)\b|\b(?:won|winning|nominated)\b.{0,30}\b(?:oscar|award|national)|\bin (?:what|which) order\b|\bwatch order\b|\bbefore (?:i|we) (?:sleep|leave|land|go)\b|\b(?:double|triple) (?:bill|feature)\b|\b\d (?:films|movies)\b.{0,40}\b(?:weekend|night|marathon)\b|\bmarathon\b|\bbased on (?:the|a) (?:book|game|novel)\b/i;
// words that say what the film should be
const TRAIT = /\b(?:funny|funnier|comed\w*|laugh\w*|hilarious|romantic|romance|rom-?com|love story|scary|scarier|horror|thriller\w*|thrilling|action|drama\w*|sad|happy|happier|dark|darker|light|lighter|bright|slow|slower|fast|faster|fast-paced|cozy|cosy|christmas|crime|heist|myster\w+|sci-?fi|science fiction|fantasy|magic\w*|superhero|war|histor\w+|animat\w+|anime|cartoon|family|kids|documentar\w+|musical|sports?|teen|zombie|space|violent|gory|newer?|recent|latest|old(?:er)?|classic|short(?:er)?|long(?:er)?|english|hindi|indian|bollywood|korean|japanese|tamil|telugu|malayalam|french|spanish|hollywood|subtitles?|series|shows?|(?:19|20)\d0s?|\d0s|uplifting|heart ?warming|inspiring|emotional|weird|quirky|intense|chill|feel-?good|twist\w*|true story)\b/i;
const WANT = /\b(?:i|we) (?:want|wanna|need|would like|feel like|prefer|am in the mood|are in the mood)\b|\b(?:i|we)'(?:d|m|re) (?:like|love|in the mood|looking)\b|\b(?:something|anything) \w+|\b(?:give|show|find|get|suggest) (?:me|us)\b|\blooking for\b|\bin the mood\b|\bmore \w+|\bless \w+|\bno more\b|\bnot too\b|\bchahiye\b|\bdikhao?\b|\bdekhna\b/i;

const wordsOf = (s) => clean(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2);

/** Sort what they said. q: the open card ({question, options:[{label}], about, offer}) or null.
 *  -> { kind, sure } */
export function sortLocal(text, q = null) {
  const raw = clean(text), s = raw.replace(FILLER, "") || raw, low = s.toLowerCase();
  if (!/\p{L}/u.test(s)) return { kind: "chat", sure: true };
  if (BACK.test(s) && low.split(" ").length <= 9) return { kind: "back", sure: true };
  if (SKIP.test(s)) return { kind: "skip", sure: true };
  if (PICK.test(s)) return { kind: "pick", sure: true };
  if (TRAILER.test(s)) return { kind: "ask", sure: true };
  const hitsCard = q && !q.about ? cardWords(s, q) : 0;
  // "yes" to a yes/no-ish card is an answer for the model to place; on its own it's small talk
  if (CHAT.test(s)) return { kind: hitsCard ? "answer" : "chat", sure: true };
  if (!q?.about && ANY.test(s)) return { kind: "skip", sure: true };   // after "Keep going" "seen them" is the reason, not a skip
  if (REQUEST.test(s)) return ODD.test(s) ? { kind: "odd", sure: true } : { kind: "wish", sure: TRAIT.test(s) };
  // a card's own words said back with a rising tone ("absurd?") are still an answer
  if (QUESTION.test(s)) return { kind: "ask", sure: !(hitsCard && s.split(" ").length <= 3) && !(TRAIT.test(s) && WANT.test(s)) };
  if (/\?\s*$/.test(s)) return hitsCard >= 1 && s.split(" ").length <= 4 ? { kind: "answer", sure: true } : { kind: "ask", sure: false };
  if (ODD.test(s)) return { kind: "odd", sure: s.split(" ").length >= 6 };
  if (q?.about) return { kind: "answer", sure: true };
  const traits = TRAIT.test(s), wants = WANT.test(s);
  if (hitsCard && !(wants && newTraits(s, q))) { const n = newTraits(s, q); return { kind: n >= 2 || (n && s.split(" ").length >= 6) ? "wish" : "answer", sure: true }; }
  if (traits || wants) return { kind: "wish", sure: traits };
  return { kind: "answer", sure: s.split(" ").length <= 8 };
}
/** How many of their words are on the card (the question or its answers). */
function cardWords(s, q) {
  const card = new Set(wordsOf(`${q.question || ""} ${(q.options || []).map((o) => o.label).join(" ")}`).filter((w) => !COMMON.has(w)));
  return wordsOf(s).filter((w) => card.has(w)).length;
}
const COMMON = new Set("the and you your for with this that does should want prefer like more what which have some any tonight story film movie movies films something bit".split(" "));
/** Film words they used that the card doesn't mention: more than the card asked about. */
function newTraits(s, q) {
  const card = `${q?.question || ""} ${(q?.options || []).map((o) => o.label).join(" ")}`.toLowerCase();
  const found = new Set((s.toLowerCase().match(new RegExp(TRAIT.source, "gi")) || []));
  return [...found].filter((w) => !card.includes(w.slice(0, 5))).length;
}
export const KINDS = ["answer", "wish", "ask", "odd", "skip", "back", "pick", "more", "good", "chat"];

// ---------- genres are ruled out only when they say so ----------
// (Dec 24 2026) "Laughing my ass out" had banned Drama, Romance, Family and History. A ban is a hard limit, so it needs the
// genre (or what people call it) and a "no" in the same breath, in THEIR words.
const CALLED = {
  Horror: "horror|scary|ghosts?|slashers?|bhoot\\w*", Romance: "romance|romantic|love stor(?:y|ies)|rom-?coms?", Comedy: "comed\\w*|funny", Drama: "dramas?",
  Animation: "animat\\w*|cartoons?|anime", Documentary: "documentar\\w*", "Science Fiction": "sci-?fi|science fiction|space|aliens?", "Sci-Fi & Fantasy": "sci-?fi|science fiction|fantasy",
  War: "wars?", "War & Politics": "wars?|politic\\w*", Western: "westerns?|cowboys?", Music: "music\\w*", Musical: "music\\w*", History: "histor\\w*|period", Family: "family|kids'?|children'?s", Kids: "kids'?|children'?s|cartoons?",
  Crime: "crimes?|gangsters?|mafia", Thriller: "thrillers?", Action: "action|fighting", "Action & Adventure": "action|adventure", Adventure: "adventures?", Fantasy: "fantasy|magic\\w*", Mystery: "myster\\w*", Reality: "reality",
};
const NEG = "no|not|nothing|don'?t|dont|do not|without|avoid|skip|never|hate|except|anything but|ruling out|rule out|mat|nahi|nahin|bina|sick of|tired of|enough";
export function namedBan(text, genre) {
  const g = CALLED[genre]; if (!g) return false;
  const word = new RegExp(`\\b(?:${g})(?!\\w)`, "i"), neg = new RegExp(`\\b(?:${NEG})\\b`, "i"), soft = /\b(?:not (?:just|only|necessarily)|don'?t mind|do not mind|no problem with|not too|nothing wrong)\b/i;
  return clean(text).replace(/\banything but\b/gi, "no").split(/[,.;!?|]|\bbut\b|\blekin\b|\bjust\b(?! )/i).some((c) => word.test(c) && neg.test(c) && !soft.test(c));
}
/** Their own words out of the notes the app keeps ("Question → answer" holds the app's words too: only the answer counts). */
export const ownWords = (notes) => (notes || []).map((n) => String(n?.text ?? n ?? "")).map((t) => t.includes("→") ? t.slice(t.lastIndexOf("→") + 1) : t).join(" | ");
