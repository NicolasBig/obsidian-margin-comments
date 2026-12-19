// node selftest.js — vérifie le parseur (obsidian/codemirror simulés)
const Module = require("module"), load = Module._load;
Module._load = (n, ...a) => (["obsidian", "@codemirror/view", "@codemirror/state"].includes(n)
	? new Proxy({}, { get: () => class { static define() { return {}; } static fromClass() {} } }) : load(n, ...a));
const { parse, enabled, setProps, commentsKey, mentionRe } = require("./main.js"), assert = require("assert");
const doc = "Le ==PARP1==%%a1b2 Nicolas Bigot · 2026-11-23 : vérifier%%%%a1b2 Moi · 2026-11-24 : ok%% est %%note libre%% x ==y==%%zz99 ✓ A · 2026-01-01 : fini%%";
const t = parse(doc);
assert.equal(t.length, 3);
assert.equal(doc.slice(t[0].hl.from, t[0].hl.to), "==PARP1==");
assert.equal(t[0].replies.length, 1);
assert.equal(t[0].replies[0].text, "ok");
assert.equal(t[1].root.id, null);
assert.equal(t[1].root.text, "note libre");
assert.equal(t[1].hl, null);
assert.ok(t[2].root.resolved);
assert.equal(doc.slice(t[2].hl.from, t[2].hl.to), "==y==");
const c2 = parse("==x==%%ab12 Marie · 2026-11-23 · #1e90ff : bleu%%")[0];
assert.equal(c2.root.color, "#1e90ff");
assert.equal(c2.root.text, "bleu");
assert.equal(t[0].root.color, null);
// propriétés
const ap = (text, cs) => [].concat(cs).sort((a, b) => b.from - a.from).reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to ?? c.from), text);
const on = (d) => ap(d, setProps(d, { [commentsKey(d)]: "true" }));
assert.equal(enabled("texte"), false);
assert.equal(enabled("---\ncomments: true\n---\nx"), true);
assert.equal(enabled("---\ncommentaires: false\n---\nx"), false);
for (const d of ["x", "---\ntags: [a]\n---\nx", "---\ntags: a\ncomments: false\n---\nx", "---\ncommentaires: non\n---\nx"]) assert.ok(enabled(on(d)), d);
assert.equal(on("---\ntags: a\n---\nx"), "---\ntags: a\ncomments: true\n---\nx");
const sig = { "modifié par": "Marie Curie", "modifié le": "2026-11-23" };
const d1 = ap("x", setProps("x", sig));
assert.equal(d1, "---\nmodifié par: Marie Curie\nmodifié le: 2026-11-23\n---\nx");
assert.equal(setProps(d1, sig), null); // déjà signé aujourd'hui : rien
assert.equal(ap(d1, setProps(d1, { "modifié par": "Nicolas Bigot" })), "---\nmodifié par: Nicolas Bigot\nmodifié le: 2026-11-23\n---\nx");
// mentions
const re = mentionRe("Marie Curie");
assert.ok(re.test("voir @Marie") && re.test("@marie_curie ?") && !re.test("@Mariette"));
console.log("✓ selftest OK");

// marge : la carte sélectionnée reste à la hauteur de son passage, les autres s'écartent sans se chevaucher
{
	const { stack } = require("./main.js");
	const it = [{ y: 100, h: 50 }, { y: 110, h: 50 }, { y: 120, h: 50 }];
	assert.deepEqual(stack(it, -1), [100, 158, 216]); // aucune sélection : empilées vers le bas
	assert.deepEqual(stack(it, 2), [4, 62, 120]); // la 3e reste à 120, les autres remontent
	assert.deepEqual(stack([{ y: 10, h: 50 }, { y: 20, h: 50 }], 1), [-38, 20]); // la carte focus garde sa hauteur, même en haut de note
}

// du code n'est jamais un commentaire : R écrit x %% 2 (modulo), comme Obsidian qui ne masque pas %% dans le code
{
	assert.equal(parse("ok `x %% 2 == 0 %%` fin").length, 0); // code en ligne
	assert.equal(parse("```r\nif (x %% 2 == 0) y <- x %% 3\n```\n%%vrai%%").length, 1); // bloc de code
	assert.equal(parse("```r\nif (x %% 2 == 0) y <- x %% 3\n```\n%%vrai%%")[0].root.text, "vrai");
	assert.equal(parse("~~~\na %%b%%\n").length, 0); // bloc non fermé : jusqu'à la fin, comme Obsidian
}
assert.equal(parse("==a==%%ab12 Marie · 2026-11-23 : lancer `make` ici%%")[0].root.text, "lancer `make` ici"); // code dans le commentaire : gardé

// un commentaire qui finit par « % » le garde, et « %%% » ne casse pas le commentaire
{
	const { clean, line } = require("./main.js");
	const back = (txt) => { const d = "==x==" + line({ id: "ab12", author: "A", date: "2026-01-01", text: clean(txt) }), t = parse(d); return [t.length, t[0].root.text.trim(), d.slice(t[0].root.to)]; };
	assert.deepEqual(back("rendement de 50%"), [1, "rendement de 50%", ""]);
	assert.deepEqual(back("a %%% b"), [1, "a % b", ""]);
}

// un nom d'auteur ne peut pas casser le format « id Auteur · date : texte »
{
	const { authorName, line } = require("./main.js");
	assert.equal(authorName("  Marie · Curie % "), "Marie Curie");
	assert.equal(authorName("✓ Paul"), "Paul"); // « ✓ » au début se lirait « résolu »
	assert.equal(authorName(" % "), "Moi");
	const d = "==x==" + line({ id: "ab12", author: authorName("A · B%"), date: "2026-01-01", text: "ok" });
	assert.equal(parse(d)[0].root.author, "A B");
}
// @Prénom_Nom vise une seule personne ; @Prénom reste valable pour tous ceux qui ont ce prénom
{
	const re = mentionRe("Marie Curie");
	assert.ok(re.test("@Marie_Curie") && re.test("@Marie"));
	assert.ok(!re.test("@Marie_Dupont"), "@Marie_Dupont ne vise pas Marie Curie");
	assert.ok(!re.test("@Marie-Claire"));
	assert.ok(mentionRe("Jean-Pierre Dupont").test("@jean-pierre_dupont"));
}
