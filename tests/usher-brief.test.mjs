import * as B from "../usher/brief.js";
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const G = ["Comedy","Romance","Drama","Thriller","Action","Adventure","Crime","Mystery","Science Fiction","Fantasy","Animation","Family","Horror","History","Music"];
const pool = Array.from({ length: 200 }, (_, i) => ({ id: "movie:" + i, media_type: "movie", title: "T" + i, year: 1975 + Math.floor(rnd() * 50),
  genres: [G[Math.floor(rnd() * G.length)], G[Math.floor(rnd() * G.length)]].filter((x, j, a) => a.indexOf(x) === j),
  original_language: rnd() < 0.6 ? "en" : rnd() < 0.5 ? "hi" : "ko", votes: Math.floor(rnd() * 20000), rating: 5 + rnd() * 4 }));
const b = B.newBrief();
B.applyPatch(b, { want: ["mood:light"] });
let r = B.recommend(b, pool, new Set(), { rand: rnd }); r.forEach((c) => b.shown.push(c.id));
console.log("turn1", B.describe(b), r.map((c) => c.genres.join("/") + (c.wildcard ? " [W]" : "")));
B.applyPatch(b, { want: ["era:recent"] });
r = B.recommend(b, pool, new Set(), { rand: rnd }); r.forEach((c) => b.shown.push(c.id));
console.log("turn2", B.describe(b), r.map((c) => c.genres.join("/") + " " + c.year));
B.applyPatch(b, { never_genres: ["Horror"] }); B.applyPatch(b, {}); B.applyPatch(b, {});
console.log("after 3 quiet turns:", B.describe(b));
B.applyPatch(b, { fresh_start: true }); console.log("fresh:", B.describe(b));
// interview
const b2 = B.newBrief(); const iv = B.startInterview(b2, pool, new Set(), { budget: 5 });
const ans = { feel: "mood:thrill", era: "era:recent", fame: "any", lang: "lang:en", acclaim: "acclaimed", romance: "!mood:romance", laugh: "!mood:comedy" };
let q; while ((q = B.nextQuestion(iv))) { const o = ans[q.id] || q.options[0][0]; B.answer(iv, o); console.log("Q", q.id, "→", o, "alive", B.alive(iv), q.options.length + " opts"); }
const rv = B.reveal(iv, b2, rnd); console.log("reveal", rv.map((c) => `${c.genres.join("/")} ${c.year} ${c.original_language} ★${c.rating.toFixed(1)}${c.wildcard ? " [W]" : ""}`));
B.interviewToBrief(b2, iv); console.log("brief after interview:", B.describe(b2));
