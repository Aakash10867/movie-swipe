// The three seen-it answers use one set of words everywhere (owner, Dec 16 2026): the app's gesture.js SEEN and the
// functions' _shared/seen.ts must match, and no old wording may be left in the app or the functions.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { SEEN, UNRATED, verdictOf, seenLabel, seenWord } from "../gesture.js";

const ts = readFileSync(new URL("../supabase/functions/_shared/seen.ts", import.meta.url), "utf8");
for (const k of ["liked", "meh", "disliked"]) assert.ok(ts.includes(`${k}: { icon: "${SEEN[k].icon}", label: "${SEEN[k].label}" }`), k);
assert.ok(ts.includes(`{ icon: "${UNRATED.icon}", label: "${UNRATED.label}" }`));

assert.equal(verdictOf({ status: "watched", liked: true }), "liked");
assert.equal(verdictOf({ status: "watched", liked: null }), "meh");
assert.equal(verdictOf({ status: "watched", liked: null, unrated: true }), "unrated");
assert.equal(verdictOf({ status: "watched", liked: false }), "disliked");
assert.equal(verdictOf({ status: "want" }), null);
assert.equal(seenLabel("meh"), "😐 Seen, meh");
assert.equal(seenLabel("disliked", false), "Seen, didn't like it");
assert.equal(seenWord("liked"), "liked it");

const files = ["../app.js", "../index.html", "../topics.js", "../supabase/functions/usher-token/brief.ts", "../supabase/functions/deck/index.ts", "../supabase/functions/extras/index.ts", "../supabase/functions/usher-pick/index.ts"];
const OLD = [/Watched, liked/, /Watched, didn't/, /"Seen, liked"/, /"Seen, didn't like"/, /Seen and liked/, /Seen and didn't like/, /watched, LOVED/, /"LIKED IT"/, /"NOT FOR ME"/, /Seen it, liked it/, /Seen it, not for me/, /Watched 👍/, /Watched 👎/, /"👍 Seen"/, /"👎 Seen"/];
for (const f of files) {
  const s = readFileSync(new URL(f, import.meta.url), "utf8");
  for (const re of OLD) assert.ok(!re.test(s), `${f} still says ${re}`);
}
console.log("seen words ok");
