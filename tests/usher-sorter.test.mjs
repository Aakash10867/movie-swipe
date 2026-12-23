// The Sorter on things really said to Usher (from usher_steps, no names) and harder ones: every change is replayed here.
import assert from "node:assert";
import { sortLocal, namedBan, ownWords } from "../usher/sorter.js";
const card = (question, ...labels) => ({ question, options: labels.map((label) => ({ label })) });
const Z = card("Should the humor be zany or grounded?", "Zany, over-the-top", "Grounded"), J = card("Do you want a hopeful or bittersweet journey?", "Hopeful", "Bittersweet");
const G = card("Something like Young Frankenstein?", "Yes, like that", "Lighter", "Darker"), P = card("Which sounds better tonight?", "English comedy drama, 2010", "Hindi thriller, 2015", "Neither");
const E = card("How much energy do you have tonight?", "Wide awake", "A bit tired"), D = card("Do you want high-stakes action or dialogue?", "Action", "Dialogue"), K = { question: "What's not quite right about these three?", options: [], about: ["movie:1"] };
const T = [
  // real
  [Z, "What does zany mean?", "ask"], [J, "I want something romantic.", "wish"],
  [card("Do you prefer art-centered or character-focused romance?", "Art", "Character"), "something romantic, something comedy, you know, and in the set in the Christmas time.", "wish"],
  [card("How should it leave you?", "😊 Smiling", "😶 Shaken"), "Laughing my ass out", "wish|answer"], [P, "English movies", "wish|answer"], [P, "Indian movies", "wish"],
  [P, "focus on good comedy, romantic comedy or drama is fine", "wish"], [P, "Any", "skip"], [card("Are you in the mood for chaos?", "Yes", "No"), "zany bright comedy movie", "wish"],
  [K, "Not the story I want", "answer"], [K, "I had seen them.", "answer"], [K, "newer films only", "answer"], [K, "Seen them", "answer"], [G, "I have not seen this", "skip"], [G, "Don't know, haven't seen it", "skip"],
  [P, "Haven't seen both", "skip"], [P, "I have not seen either of them", "skip"], [E, "wide awake", "answer"], [D, "Action would be great.", "answer"],
  [card("Is the focus on war or domestic politics?", "War", "Politics"), "Can be anything", "skip"], [card("Should the humor be absurd or relatable?", "Absurd", "Relatable"), "absurd comedy", "answer"],
  [card("Is your perfect hero an outcast or team?", "Outcast", "Team"), "It can be solo or a couple or a family thing", "answer|wish"], [card("Prefer a solo hero or a duo?", "Solo", "Duo"), "all languages except Hindi", "wish"],
  [card("Should the story center on a specific talent?", "Yes", "No"), "On coming over hardship", "answer"],
  // questions leave the card alone
  [Z, "who is in the first one?", "ask"], [Z, "Is it on Netflix?", "ask"], [Z, "play the trailer of the second one", "ask"], [Z, "does the dog die in it?", "ask"], [Z, "Umm wait, what's that about?", "ask"], [Z, "zany matlab kya hota hai", "ask"], [Z, "how long is Notting Hill?", "ask"], [Z, "tell me more about the third one", "ask"],
  // requests that only look like questions
  [Z, "can you show me something funnier?", "wish"], [Z, "how about a thriller", "wish"], [Z, "is there anything newer?", "wish"], [Z, "do you have any Korean ones?", "wish"],
  // commands
  [Z, "go back", "back"], [Z, "can we go back please", "back"], [Z, "undo that", "back"], [Z, "skip this one", "skip"], [Z, "next question", "skip"], [Z, "just pick for me", "pick"], [Z, "surprise me", "pick"], [Z, "tu hi bata de", "pick"],
  // odd ones
  [Z, "something my mom and I would both like but not the one we saw last week", "odd"], [Z, "a mix of Interstellar and La La Land", "odd"], [Z, "that film with the guy from Breaking Bad in the desert", "odd"], [Z, "plan three films for a marathon this weekend", "odd"], [Z, "directed by Imtiaz Ali and not too sad", "odd"],
  // small talk moves nothing
  [Z, "thanks", "chat"], [Z, "haha nice", "chat|answer"], [Z, "okay", "chat"], [Z, "hmm let me think", "chat"], [Z, "one second", "chat"], [null, "...", "chat"],
  // traps: "back", "next" and "pick" inside a wish
  [Z, "something set back in the 90s", "wish"], [Z, "a film that takes me back to my childhood", "wish|answer"], [Z, "grounded", "answer"],
];
let bad = 0;
for (const [q, text, want] of T) { const r = sortLocal(text, q); if (!want.split("|").includes(r.kind)) { bad++; console.log(`✗ "${text}" → ${r.kind} (wanted ${want})`); } }
assert.equal(bad, 0, `${bad} of ${T.length} sorted wrong`);

// genres are ruled out only when they say so
for (const g of ["Drama", "Romance", "Family", "History"]) assert.ok(!namedBan("Laughing my ass out", g), g);
assert.ok(namedBan("no horror or romance please", "Horror") && namedBan("no horror or romance please", "Romance"));
assert.ok(namedBan("horror nahi chahiye", "Horror") && namedBan("I don't want a documentary", "Documentary") && namedBan("nothing scary", "Horror") && namedBan("anything but a rom-com", "Romance"));
assert.ok(!namedBan("not sad, something funny", "Comedy") && !namedBan("I don't mind romance", "Romance") && !namedBan("not too much drama", "Drama") && !namedBan("newer films only", "Drama") && !namedBan("no, I want a comedy", "Comedy"));
assert.ok(!namedBan(ownWords([{ text: "Not a drama or a comedy? → Pure laughs" }]), "Drama"), "the app's own question never bans a genre");
console.log(`usher-sorter: ${T.length} phrases ok`);
