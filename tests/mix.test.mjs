// node tests/mix.test.mjs — variety maths: acclaim bar, exposure-corrected learning, regions/tones, sequencing
import * as M from "../mix.js";
import assert from "node:assert/strict";
const t = (o) => ({ media_type: "movie", genres: ["Drama"], original_language: "en", year: 2018, rating: 7, votes: 3000, runtime: 110, ...o });
// the bar
assert.ok(M.passesBar(t({ title: "The Godfather", year: 1972, rating: 8.7, votes: 21000, genres: ["Drama", "Crime"] })));
assert.ok(!M.passesBar(t({ year: 1974, rating: 7.1, votes: 900 })));                         // average old drama
assert.ok(M.passesBar(t({ title: "Spirited Away", year: 2001, original_language: "ja", rating: 8.5, votes: 17000, genres: ["Animation"] })));
assert.ok(!M.passesBar(t({ original_language: "ja", rating: 6.6, votes: 800 })));            // so-so Japanese film
assert.ok(M.passesBar(t({ original_language: "ml", rating: 7.4, votes: 180 })));             // well-rated Malayalam
assert.ok(M.passesBar(t({ rating: 5.9, votes: 400 })));                                       // recent English: no bar
assert.equal(M.regionOf(t({ original_language: "ko" })), "eastasia");
assert.equal(M.regionOf(t({ original_language: "fr" })), "europe");
assert.equal(M.formatOf(t({ genres: ["Animation", "Family"] })), "animated");
assert.equal(M.mainTone(t({ genres: ["Thriller", "Crime", "Drama"] })), "tense");
// default era leans recent
const fresh = M.personTarget([], {}, "movie");
assert.ok(fresh.decade["20s"] + fresh.decade["10s"] > 0.6 && fresh.decade.pre80 < 0.06);
// exposure correction: Godfather liked out of 6 old films shown, recent liked at the same rate → no big jump to pre80
const old = [1972, 1975, 1971, 1977, 1974, 1979].map((y, i) => t({ year: y, rating: 8.2, votes: 5000, id: "o" + i }));
const recent = Array.from({ length: 30 }, (_, i) => t({ year: 2015 + (i % 10), id: "r" + i }));
const pos = [old[0], ...recent.filter((_, i) => i % 6 === 0)];
const learned = M.personTarget(pos, {}, "movie", [...old, ...recent]);
assert.ok(learned.decade.pre80 < 0.08, "one liked classic must not flip the era: " + learned.decade.pre80);
// …but someone who likes most old films they see does shift
const oldMany = Array.from({ length: 16 }, (_, i) => t({ year: 1960 + i, rating: 8.2, votes: 5000 }));
const fan = M.personTarget([...oldMany.slice(0, 14), recent[0], recent[1]], {}, "movie", [...oldMany, ...recent.slice(0, 16)]);
assert.ok(fan.decade.pre80 > learned.decade.pre80 * 2, "a real classics fan does shift: " + fan.decade.pre80);
// language prefs zero out regions nobody accepts
const enOnly = M.personTarget([], { langs: ["en", "hi"] }, "movie");
assert.equal(enOnly.region.eastasia, 0);
// sequencing: no same main genre / tone back-to-back, director at most once per 12
const deck = [t({ id: 1, genres: ["Thriller"] }), t({ id: 2, genres: ["Thriller"] }), t({ id: 3, genres: ["Comedy"] }), t({ id: 4, genres: ["Crime"] }),
  t({ id: 5, genres: ["Science Fiction"] }), t({ id: 6, genres: ["Romance"], directors: ["X"] }), t({ id: 7, genres: ["Drama"], directors: ["X"] }), t({ id: 8, genres: ["Fantasy"] })];
M.spread(deck);
for (let i = 1; i < deck.length; i++) assert.notEqual(deck[i].genres[0], deck[i - 1].genres[0]);
// categories that ask for old or foreign titles lift that part of the bar
assert.deepEqual(M.barSkipFor("Old classics"), { old: true, foreign: false });
assert.deepEqual(M.barSkipFor("Cozy anime nights"), { old: false, foreign: true });
assert.deepEqual(M.barSkipFor("Heist"), { old: false, foreign: false });
assert.ok(M.passesBar(t({ year: 1974, rating: 7.1, votes: 900 }), { old: true }));
assert.ok(!M.passesBar(t({ year: 1974, rating: 7.1, votes: 900, original_language: "ja" }), { old: true }));
console.log("mix: all good");
