// Commentaires en marge (Margin comments) — commentaires natifs Obsidian dans la marge.
// Auteur : Nicolas Bigot. Licence MITNC-1.0, voir LICENSE.
// Format : ==passage==%%id Auteur · AAAA-MM-JJ : texte%%   (réponse = même id ; ✓ après l'id = résolu)
// Un %%texte%% sans id est aussi affiché (carte simple).
// En plus : @Prénom dans un commentaire → panneau « Pour moi » de la personne ;
// chaque note modifiée reçoit les propriétés « modifié par » et « modifié le ».
const { Plugin, PluginSettingTab, Setting, ItemView, Notice, MarkdownView, setIcon, editorLivePreviewField, editorInfoField } = require("obsidian");
const { ViewPlugin, Decoration, WidgetType, EditorView } = require("@codemirror/view");
const { StateEffect, StateField, Transaction } = require("@codemirror/state");

const INBOX = "nc-inbox";
const SIGN_BY = "modifié par", SIGN_ON = "modifié le";
const MENTION = /@[\p{L}][\p{L}_-]*/gu;

const CMT = /%%([^\n]*?)%%/g; // ponytail: commentaires sur une ligne seulement (les blocs %% multilignes sont ignorés)
// la couleur de l'auteur voyage avec le commentaire : même rendu sur tous les ordinateurs
const META = /^([a-z0-9]{4}) (✓ )?(.+?) · (\d{4}-\d{2}-\d{2})(?: · (#[0-9a-fA-F]{6}))? : ([\s\S]*)$/;

// « %% » fermerait le commentaire : jamais deux % de suite ; un % final est suivi d'une espace (« 50% » + « %% » = « 50%%% »)
const clean = (s) => s.replace(/%{2,}/g, "%").replace(/\s*\n\s*/g, " ").trim().replace(/%$/, "% ");
const today = () => new Date().toLocaleDateString("sv"); // AAAA-MM-JJ
const line = (c) => (c.id
	? `%%${c.id} ${c.resolved ? "✓ " : ""}${c.author} · ${c.date}${c.color ? " · " + c.color : ""} : ${c.text}%%`
	: `%%${c.text}%%`);
// nom d'auteur sûr pour le format : ni « · » ni « % », pas de « ✓ » au début (il se lirait « résolu »)
const authorName = (v) => v.replace(/[·%]/g, " ").replace(/^[\s✓]+/, "").replace(/\s+/g, " ").trim() || "Moi";
const fmt = (id, author, color, text) => line({ id, author, color, date: today(), text: clean(text) });
// commentaire sans couleur (ancien format) : couleur tirée du nom, identique partout
let ME = null; // le plugin : mes anciens commentaires sans couleur prennent ma couleur
const colorOf = (c) => {
	if (c.color) return c.color;
	if (!c.author) return "var(--color-accent)";
	if (ME && c.author === ME.settings.author) return ME.myColor();
	let h = 0;
	for (const ch of c.author) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return `hsl(${h % 360} 65% 45%)`;
};
const toHex = (css) => { const x = document.createElement("canvas").getContext("2d"); x.fillStyle = css; return x.fillStyle; };
const newId = (doc) => {
	let id;
	do id = Math.random().toString(36).slice(2, 6).padEnd(4, "0"); while (doc.includes(`%%${id} `));
	return id;
};

// blocs ``` ou ~~~ (jusqu'à la fin si non fermés) et `code en ligne` : Obsidian n'y voit pas de commentaire
const CODE = /^(`{3,}|~{3,})[^\n]*\n(?:[\s\S]*?^\1[ \t]*$|[\s\S]*)|`[^`\n]+`/gm;
// même longueur, sauts de ligne gardés : les positions trouvées valent pour le texte d'origine
const hideCode = (text) => text.replace(CODE, (m) => m.replace(/[^\n]/g, " "));

function parse(text) {
	const byId = new Map(), list = [];
	for (const m of hideCode(text).matchAll(CMT)) {
		const from = m.index, to = from + m[0].length, body = text.slice(from + 2, to - 2), x = META.exec(body);
		const c = x
			? { from, to, id: x[1], resolved: !!x[2], author: x[3], date: x[4], color: x[5] || null, text: x[6] }
			: { from, to, id: null, text: body.trim() };
		if (c.id && byId.has(c.id)) { byId.get(c.id).replies.push(c); continue; }
		const t = { key: c.id || "p" + from, root: c, replies: [], hl: null };
		if (text.slice(from - 2, from) === "==") { // ==passage== juste avant le commentaire
			const open = text.lastIndexOf("==", from - 3), lineStart = text.lastIndexOf("\n", from - 1) + 1;
			if (open >= lineStart) t.hl = { from: open, to: from };
		}
		if (c.id) byId.set(c.id, t);
		list.push(t);
	}
	return list;
}

const anchorOf = (t) => (t.hl ? t.hl.from : t.root.from);

// Hauteur de chaque carte dans la marge. items : { y (hauteur du passage), h (hauteur de la carte) }, triés par position.
// La carte « focus » (sélectionnée ou en cours de saisie) est posée à la hauteur de son passage ;
// celles d'avant remontent au-dessus d'elle, celles d'après descendent en dessous, sans chevauchement.
// Sans carte focus, elles s'empilent vers le bas depuis la première.
const GAP = 8;
const stack = (items, focus) => {
	const out = items.map((it) => it.y);
	const f = focus >= 0 ? focus : 0;
	for (let i = f + 1, y = out[f] + (items[f]?.h || 0) + GAP; i < items.length; i++) { out[i] = Math.max(items[i].y, y); y = out[i] + items[i].h + GAP; }
	for (let i = f - 1, y = out[f] - GAP; i >= 0; i--) { out[i] = Math.min(items[i].y, y - items[i].h); y = out[i] - GAP; }
	// ponytail: en haut de note, les cartes d'avant peuvent sortir par le haut ; un clic sur leur bulle les ramène
	return out;
};

// Propriété « comments » (ou « commentaires ») : true → les %% vont dans la marge.
// Absente ou false → la note garde les %% natifs d'Obsidian, intacts. Recherche : [comments:true]
const FM = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const PROP = /^(comments|commentaires):[ \t]*(.*)$/m;
const enabled = (text) => {
	const fm = FM.exec(text), p = fm && PROP.exec(fm[1]);
	return !!p && /^["']?(true|on|yes|oui)["']?\s*$/i.test(p[2]);
};
const commentsKey = (text) => { const fm = FM.exec(text), p = fm && PROP.exec(fm[1]); return p ? p[1] : "comments"; };
// remplace ou ajoute des propriétés à valeur simple ; null si rien ne change.
// Modifications minimales (ligne par ligne, jamais tout le bloc) : sûres même si un autre éditeur du fichier écrit en même temps.
const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const setProps = (text, props) => {
	const fm = FM.exec(text), ch = [];
	if (!fm) return [{ from: 0, insert: `---\n${Object.entries(props).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n` }];
	let add = "";
	for (const [k, v] of Object.entries(props)) {
		const l = `${k}: ${v}`, m = new RegExp(`^${reEsc(k)}:.*$`, "m").exec(fm[1]);
		if (!m) add += "\n" + l;
		else if (m[0].trimEnd() !== l) ch.push({ from: 4 + m.index, to: 4 + m.index + m[0].length, insert: l });
	}
	if (add) ch.push({ from: 4 + fm[1].length, insert: add });
	return ch.length ? ch : null;
};
// « @Marie_Curie » vise la seule Marie Curie ; « @Marie » vise toutes les personnes prénommées Marie
const mentionRe = (author) => {
	const parts = author.trim().split(/\s+/).map(reEsc);
	return new RegExp(`@(?:${parts.join("_")}|${parts[0]})(?![\\p{L}_-])`, "iu");
};
const renderText = (el, text) => {
	let i = 0;
	for (const m of text.matchAll(MENTION)) {
		el.appendText(text.slice(i, m.index));
		el.createSpan({ cls: "nc-mention", text: m[0] });
		i = m.index + m[0].length;
	}
	el.appendText(text.slice(i));
};
const threadsOf = (text) => (enabled(text) ? parse(text) : []);

const setActive = StateEffect.define();
const activeField = StateField.define({
	create: () => null,
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setActive)) v = e.value;
		return v;
	},
});

class Badge extends WidgetType {
	constructor(key, n, color) { super(); this.key = key; this.n = n; this.color = color; }
	eq(o) { return o.key === this.key && o.n === this.n && o.color === this.color; }
	toDOM() {
		const s = createSpan({ cls: "nc-badge", attr: { "data-key": this.key, style: `--nc-color: ${this.color}` } });
		setIcon(s, "message-square");
		if (this.n > 1) s.createSpan({ text: String(this.n) });
		return s;
	}
	ignoreEvent() { return false; }
}

module.exports = class MarginComments extends Plugin {
	async onload() {
		this.settings = Object.assign({ author: "Moi", show: true, sign: true }, await this.loadData());
		this.settings.author = authorName(this.settings.author);
		this.signTimers = {};
		const plugin = this;
		ME = this;
		this.views = new Set();

		const margin = ViewPlugin.fromClass(class {
			constructor(view) {
				this.view = view;
				this.comp = null; // zone de saisie ouverte dans la marge
				plugin.views.add(this);
				this.layer = view.scrollDOM.createDiv("nc-layer");
				this.threads = threadsOf(view.state.doc.toString());
				this.decorations = this.deco();
				this.render();
			}
			update(u) {
				const actChanged = u.startState.field(activeField, false) !== u.state.field(activeField, false);
				if (u.docChanged) {
					this.threads = threadsOf(u.state.doc.toString());
					if (this.comp) for (const k of ["anchor", "from", "to"]) this.comp[k] = u.changes.mapPos(this.comp[k]);
					// une vraie modification de l'utilisateur, dans CET éditeur : Obsidian recopie la frappe dans les autres
					// éditeurs du même fichier (autre volet, aperçu…), qui ne doivent pas signer à leur tour ;
					// « set » = fichier rechargé (modifié ailleurs, par un collègue ou un autre plugin) : pas une frappe
					if (this.view.hasFocus && u.transactions.some((tr) => tr.docChanged && tr.annotation(Transaction.userEvent) && !tr.isUserEvent("set")))
						this.scheduleSign();
				}
				if (u.transactions.length || u.viewportChanged) this.decorations = this.deco();
				if (u.docChanged) this.render(actChanged);
				else if (actChanged) this.activate(); // mêmes cartes : elles glissent à leur place au lieu d'être recréées
				else if (u.geometryChanged || u.viewportChanged || u.heightChanged) this.place();
			}
			destroy() { this.layer.remove(); plugin.views.delete(this); }

			scheduleSign() {
				// le fichier affiché MAINTENANT (Obsidian réutilise l'éditeur quand l'onglet change de note)
				const file = (this.view.state.field(editorInfoField, false) || {}).file;
				if (plugin.settings.sign && file && file.extension === "md") plugin.sign(file);
			}

			deco() {
				const st = this.view.state, lp = st.field(editorLivePreviewField, false);
				const act = st.field(activeField, false), sel = st.selection.ranges, out = [];
				if (this.comp && this.comp.draft && this.comp.to > this.comp.from) // passage en cours de commentaire
					out.push(Decoration.mark({ class: "nc-hl is-active", attributes: { style: `--nc-color: ${plugin.myColor()}` } })
						.range(this.comp.from, this.comp.to));
				for (const t of this.threads) {
					if (t.hl) out.push(Decoration.mark({
						class: "nc-hl" + (act === t.key ? " is-active" : "") + (t.root.resolved ? " is-resolved" : ""),
						attributes: { style: `--nc-color: ${colorOf(t.root)}` },
					}).range(t.hl.from, t.hl.to));
					if (!lp) continue; // mode source : on laisse le texte brut
					[t.root, ...t.replies].forEach((c, i) => {
						if (sel.some((r) => r.from <= c.to && r.to >= c.from)) return; // curseur dedans : on montre le %%
						out.push(Decoration.replace(i ? {} : { widget: new Badge(t.key, t.replies.length + 1, colorOf(t.root)) }).range(c.from, c.to));
					});
				}
				return Decoration.set(out, true);
			}

			// Cartes gardées d'une frappe à l'autre : seule une carte dont le contenu change est refaite.
			// Les boutons lisent le fil à jour au moment du clic (card.t), jamais des positions d'avant la frappe.
			render(flash = false) {
				const act = this.view.state.field(activeField, false);
				const old = new Map((this.cards || []).map((c) => [c.sig, c]));
				this.cards = this.threads.map((t) => {
					const all = [t.root, ...t.replies];
					const sig = JSON.stringify([t.key, !!t.root.resolved, all.map((c) => [c.author, c.date, c.text, colorOf(c)])]);
					let card = old.get(sig);
					if (card) old.delete(sig);
					else card = this.card(t, sig);
					card.t = t;
					card.el.toggleClass("is-active", act === t.key);
					card.el.toggleClass("nc-flash", flash && act === t.key);
					return card;
				});
				old.forEach((c) => c.el.remove());
				this.place();
			}

			card(t, sig) {
				const el = this.layer.createDiv({ cls: "nc-card" + (t.root.resolved ? " is-resolved" : "") });
				const card = { el, t, sig };
				el.style.setProperty("--nc-color", colorOf(t.root));
				[t.root, ...t.replies].forEach((c, i) => this.entry(el, card, c, i));
				// carte repliée : seul le début du commentaire, et le nombre de réponses (tout s'affiche au clic)
				if (t.replies.length) el.createDiv({ cls: "nc-more", text: `${t.replies.length} réponse${t.replies.length > 1 ? "s" : ""}` });
				el.onmousedown = (e) => {
					if (e.target.closest("button")) return;
					// la carte reste sous la souris : c'est la note qui défile pour amener le passage en face d'elle
					// (même calcul que place() : haut de la ligne du passage)
					const sd = this.view.scrollDOM, lineTop = this.view.contentDOM.getBoundingClientRect().top + this.view.lineBlockAt(anchorOf(card.t)).top;
					const delta = lineTop - el.getBoundingClientRect().top;
					this.view.dispatch({ effects: setActive.of(card.t.key) });
					sd.scrollTop += delta;
				};
				return card;
			}

			activate() {
				const act = this.view.state.field(activeField, false);
				for (const { el, t } of this.cards || []) {
					el.toggleClass("is-active", t.key === act);
					el.toggleClass("nc-flash", t.key === act);
				}
				this.place();
			}

			entry(el, card, c, i) {
				const isRoot = i === 0, row = el.createDiv("nc-entry"), head = row.createDiv("nc-head");
				row.style.setProperty("--nc-color", colorOf(c));
				if (c.author) {
					head.createSpan({ cls: "nc-author", text: c.author });
					head.createSpan({ cls: "nc-date", text: c.date });
				}
				if (isRoot && c.resolved) head.createSpan({ cls: "nc-resolved", text: "Résolu" });
				const btns = head.createDiv("nc-btns");
				// fil et commentaire tels qu'ils sont dans la note au moment du clic
				const btn = (icon, label, fn) => {
					const b = btns.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
					setIcon(b, icon);
					b.onclick = (e) => { e.stopPropagation(); const t = card.t; fn(t, [t.root, ...t.replies][i]); };
				};
				if (c.id && isRoot) {
					btn("reply", "Répondre", (t) => this.reply(t));
					btn(c.resolved ? "rotate-ccw" : "check", c.resolved ? "Rouvrir" : "Résoudre", (t) => this.resolve(t));
				}
				btn("pencil", "Modifier", (t, cur) => this.edit(t, cur));
				btn("trash-2", "Supprimer", (t, cur) => this.remove(t, cur, isRoot));
				renderText(row.createDiv("nc-text"), c.text);
			}

			// zone de saisie dans la marge, à hauteur de « anchor » ; done(texte, from, to) avec les positions à jour
			compose(title, value, anchor, from, to, draft, done) {
				this.close(false);
				const el = this.layer.createDiv("nc-card nc-composer is-active");
				el.style.setProperty("--nc-color", plugin.myColor());
				el.createDiv({ cls: "nc-head nc-title", text: title });
				const ta = el.createEl("textarea", { cls: "nc-input" });
				ta.value = value;
				ta.placeholder = "@Prénom pour mentionner quelqu'un";
				const ok = () => {
					const v = clean(ta.value), { from, to } = this.comp;
					if (!v) return;
					this.close(false);
					done(v, from, to);
				};
				const cancel = () => { this.close(); this.view.focus(); };
				ta.onkeydown = (e) => {
					if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ok(); }
					else if (e.key === "Escape") { e.preventDefault(); cancel(); }
				};
				const bar = el.createDiv("nc-bar");
				bar.createEl("button", { text: "Annuler" }).onclick = cancel;
				bar.createEl("button", { text: "Commenter", cls: "mod-cta" }).onclick = ok;
				this.comp = { el, anchor, from, to, draft };
				this.view.dispatch({}); // surlignage provisoire + place dans la marge
				this.place();
				ta.focus();
			}
			close(refresh = true) {
				if (!this.comp) return;
				this.comp.el.remove();
				this.comp = null;
				if (refresh) { this.view.dispatch({}); this.place(); }
			}
			add() {
				const { from, to } = this.view.state.selection.main;
				this.compose("Nouveau commentaire", "", from, from, to, true, (txt, from, to) => {
					const doc = this.view.state.doc, sel = doc.sliceString(from, to);
					const c = fmt(newId(doc.toString()), plugin.settings.author, plugin.myColor(), txt);
					// surlignage seulement sur une ligne (Obsidian ne surligne pas ==…== sur plusieurs lignes)
					const ch = [{ from, to, insert: sel && !sel.includes("\n") ? `==${sel}==${c}` : sel + c }];
					const d = doc.toString();
					if (!enabled(d)) ch.push(...setProps(d, { [commentsKey(d)]: "true" })); // la note passe en mode commentaire
					this.change(ch);
				});
			}

			change(changes) {
				this.view.dispatch({ changes: [].concat(changes).sort((a, b) => a.from - b.from), userEvent: "input.comment" });
				this.scheduleSign(); // le clic a eu lieu dans la marge : l'éditeur n'a pas le focus, update() ne signerait pas
			}
			reply(t) {
				const last = t.replies[t.replies.length - 1] || t.root;
				this.compose("Répondre", "", anchorOf(t), last.to, last.to, false, (txt, from) =>
					this.change({ from, insert: fmt(t.root.id, plugin.settings.author, plugin.myColor(), txt) }));
			}
			resolve(t) { const c = t.root; this.change({ from: c.from, to: c.to, insert: line({ ...c, resolved: !c.resolved }) }); }
			edit(t, c) {
				this.compose("Modifier", c.text, anchorOf(t), c.from, c.to, false, (txt, from, to) =>
					this.change({ from, to, insert: line({ ...c, text: txt }) }));
			}
			remove(t, c, isRoot) {
				if (!isRoot) return this.change({ from: c.from, to: c.to });
				const ch = [t.root, ...t.replies].map((x) => ({ from: x.from, to: x.to }));
				if (t.hl) ch.push({ from: t.hl.from, to: t.hl.from + 2 }, { from: t.hl.to - 2, to: t.hl.to });
				this.change(ch);
			}

			place() {
				this.view.requestMeasure({
					key: this,
					read: (view) => {
						const sd = view.scrollDOM, sr = sd.getBoundingClientRect();
						const top0 = view.contentDOM.getBoundingClientRect().top - sr.top + sd.scrollTop;
						const sizer = sd.querySelector(".cm-sizer") || view.contentDOM;
						const fly = parseFloat(getComputedStyle(sd).getPropertyValue("--flyover-width")) || 0; // minimap Flyover à droite
						const left = Math.min(sizer.offsetLeft + sizer.offsetWidth + 24, sd.clientWidth - this.layer.offsetWidth - 8 - fly);
						// la zone de saisie se range juste sous la carte de même hauteur
						const items = this.cards.map((c) => ({ el: c.el, pos: anchorOf(c.t), k: 0 }));
						if (this.comp) items.push({ el: this.comp.el, pos: this.comp.anchor, k: 1 });
						items.sort((a, b) => a.pos - b.pos || a.k - b.k);
						// repère : la carte sélectionnée, sinon la dernière sélectionnée (la colonne ne se réorganise pas quand on la quitte)
						const act = view.state.field(activeField, false);
						if (act) this.lastKey = act;
						const focusEl = this.comp ? this.comp.el : (this.cards.find((c) => c.t.key === this.lastKey) || {}).el;
						return { left, focus: items.findIndex((it) => it.el === focusEl),
							items: items.map((it) => ({ el: it.el, y: top0 + view.lineBlockAt(it.pos).top, h: it.el.offsetHeight })) };
					},
					write: ({ left, focus, items }) => {
						this.layer.style.left = left + "px";
						stack(items, focus).forEach((y, i) => { items[i].el.style.top = y + "px"; });
					},
				});
			}
		}, {
			decorations: (v) => v.decorations,
			provide: (p) => EditorView.editorAttributes.of((view) => {
				const v = view.plugin(p);
				return v && (v.threads.length || v.comp) ? { class: "nc-has" } : null;
			}),
			eventHandlers: {
				mousedown(e, view) {
					const badge = e.target.closest(".nc-badge");
					if (badge) { view.dispatch({ effects: setActive.of(badge.dataset.key) }); return true; }
					const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
					const t = e.target.closest(".nc-hl") && this.threads.find((t) => t.hl && pos >= t.hl.from && pos <= t.hl.to);
					const key = t ? t.key : null;
					if (key !== view.state.field(activeField, false)) view.dispatch({ effects: setActive.of(key) });
				},
			},
		});

		this.registerEditorExtension([activeField, margin]);

		// bouton (ruban + commande) pour passer en mode commentaire ou non
		this.ribbon = this.addRibbonIcon("message-square", "Afficher / masquer les commentaires", () => this.toggle());
		this.addCommand({ id: "toggle", name: "Afficher / masquer les commentaires", callback: () => this.toggle() });
		this.apply();

		this.addCommand({ id: "add", name: "Ajouter un commentaire", editorCallback: (ed) => this.add(ed),
			hotkeys: [{ modifiers: ["Mod", "Alt"], key: "C" }] }); // Cmd+Option+C (Ctrl+Alt+C sous Windows)
		this.registerEvent(this.app.workspace.on("editor-menu", (menu, ed) =>
			menu.addItem((i) => i.setTitle("Ajouter un commentaire").setIcon("message-square-plus").onClick(() => this.add(ed)))));
		this.addSettingTab(new Tab(this));
		this.registerEvent(this.app.workspace.on("css-change", () => { this.accent = null; }));

		// « Pour moi » : panneau des commentaires qui me mentionnent, tenu à jour à chaque modification du coffre
		this.inbox = new Map(); // chemin → éléments
		this.registerView(INBOX, (leaf) => new InboxView(leaf, this));
		this.addRibbonIcon("at-sign", "Pour moi : commentaires qui vous mentionnent", () => this.openInbox());
		this.addCommand({ id: "inbox", name: "Ouvrir « Pour moi »", callback: () => this.openInbox() });
		this.status = this.addStatusBarItem();
		this.status.addClass("mod-clickable", "nc-status");
		this.status.onclick = () => this.openInbox();
		this.registerEvent(this.app.metadataCache.on("changed", (f, data) => this.scan(f, data)));
		this.registerEvent(this.app.vault.on("delete", (f) => { this.inbox.delete(f.path); this.refreshInbox(); }));
		this.registerEvent(this.app.vault.on("rename", (f, old) => { this.inbox.delete(old); this.scan(f); }));
		this.app.workspace.onLayoutReady(() => this.scanAll());
	}

	// « modifié par / modifié le », 1,5 s après la dernière frappe ; au plus une fois par jour et par personne.
	// Écrit par l'API fichier d'Obsidian, jamais par l'éditeur : un éditeur en train de changer de note
	// (ou vidé par un autre plugin) avait un contenu vide, et le signer effaçait la note.
	sign(file) {
		clearTimeout(this.signTimers[file.path]);
		this.signTimers[file.path] = setTimeout(async () => {
			delete this.signTimers[file.path];
			if (this.app.vault.getAbstractFileByPath(file.path) !== file) return; // supprimée ou renommée entre-temps
			const by = this.settings.author, on = today();
			const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
			if (fm[SIGN_BY] === by && String(fm[SIGN_ON]) === on) return;
			try { await this.app.fileManager.processFrontMatter(file, (f) => { f[SIGN_BY] = by; f[SIGN_ON] = on; }); }
			catch (e) { console.warn("[Commentaires en marge] signature impossible", file.path, e); }
		}, 1500);
	}

	// commentaires non résolus qui me mentionnent, auxquels je n'ai pas répondu depuis
	mineIn(file, text) {
		const me = this.settings.author, re = mentionRe(me), out = [];
		for (const t of threadsOf(text)) {
			if (!t.root.id || t.root.resolved) continue;
			const all = [t.root, ...t.replies];
			let i = all.length - 1;
			while (i >= 0 && !(re.test(all[i].text) && all[i].author !== me)) i--;
			if (i < 0 || all.slice(i + 1).some((c) => c.author === me)) continue;
			out.push({ file, key: t.key, pos: anchorOf(t), passage: t.hl ? text.slice(t.hl.from + 2, t.hl.to - 2) : "", c: all[i] });
		}
		return out;
	}

	async scan(file, text, refresh = true) {
		if (file.extension !== "md") return;
		const items = this.mineIn(file, text ?? await this.app.vault.cachedRead(file));
		if (items.length) this.inbox.set(file.path, items); else this.inbox.delete(file.path);
		if (refresh) this.refreshInbox();
	}

	async scanAll() {
		this.inboxFor = this.settings.author;
		this.inbox.clear();
		for (const f of this.app.vault.getMarkdownFiles()) {
			const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter;
			if (fm && /^(true|on|yes|oui)$/i.test(String(fm.comments ?? fm.commentaires))) await this.scan(f, null, false);
		}
		this.refreshInbox();
	}

	refreshInbox() {
		const n = [...this.inbox.values()].reduce((a, l) => a + l.length, 0);
		this.status.setText(n ? `@ ${n}` : "");
		// au démarrage, puis à chaque nouvelle mention : une bulle d'alerte, cliquable
		if (n > (this.lastN || 0)) {
			const nt = new Notice(this.lastN == null
				? `@ Pour moi : ${n} commentaire${n > 1 ? "s" : ""} vous mentionne${n > 1 ? "nt" : ""}. Cliquez pour voir.`
				: `@ Nouvelle mention pour vous (${n} au total). Cliquez pour voir.`, 10000);
			(nt.noticeEl || nt.containerEl).onclick = () => this.openInbox();
		}
		this.lastN = n;
		this.status.setAttr("aria-label", "Pour moi : commentaires qui vous mentionnent");
		this.app.workspace.getLeavesOfType(INBOX).forEach((l) => l.view.render());
	}

	async openInbox() {
		let leaf = this.app.workspace.getLeavesOfType(INBOX)[0];
		if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); await leaf.setViewState({ type: INBOX, active: true }); }
		this.app.workspace.revealLeaf(leaf);
	}

	// ouvre la note au bon passage et sélectionne la carte
	async reveal(it) {
		if (!this.settings.show) await this.toggle();
		const ws = this.app.workspace;
		const open = ws.getLeavesOfType("markdown").find((l) => l.view.file === it.file); // déjà ouverte : on y va
		if (open) ws.setActiveLeaf(open, { focus: true });
		else await ws.getLeaf(false).openFile(it.file);
		// un autre plugin (Mononote…) a pu basculer vers un autre onglet : on prend la vue réellement active
		const view = ws.getActiveViewOfType(MarkdownView);
		if (!view || view.file !== it.file || !view.editor) return;
		const cm = view.editor.cm, pos = Math.min(it.pos, cm.state.doc.length);
		cm.dispatch({ selection: { anchor: pos }, effects: [EditorView.scrollIntoView(pos, { y: "center" }), setActive.of(it.key)] });
		cm.focus();
	}

	add(editor) {
		if (!this.settings.show) this.toggle();
		const v = [...this.views].find((v) => v.view === editor.cm);
		if (v) v.add();
	}

	// ma couleur : celle choisie dans les réglages, sinon la couleur d'accent d'Obsidian (en #rrggbb)
	// (appelée à chaque frappe pour chaque carte : on garde la couleur d'accent jusqu'au prochain changement de thème)
	myColor() {
		return this.settings.color || (this.accent ??= toHex(getComputedStyle(document.body).getPropertyValue("--color-accent").trim()));
	}

	async toggle() {
		this.settings.show = !this.settings.show;
		this.apply();
		await this.saveData(this.settings);
	}

	apply() {
		document.body.toggleClass("nc-off", !this.settings.show);
		this.ribbon.toggleClass("is-active", this.settings.show);
		this.views.forEach((v) => v.place());
	}

	onunload() { document.body.removeClass("nc-off"); Object.values(this.signTimers).forEach(clearTimeout); }
};

class InboxView extends ItemView {
	constructor(leaf, plugin) { super(leaf); this.plugin = plugin; }
	getViewType() { return INBOX; }
	getDisplayText() { return "Pour moi"; }
	getIcon() { return "at-sign"; }
	async onOpen() { this.render(); }
	render() {
		const el = this.contentEl;
		el.empty();
		el.addClass("nc-inbox");
		const items = [...this.plugin.inbox.values()].flat().sort((a, b) => b.c.date.localeCompare(a.c.date));
		el.createDiv({ cls: "nc-inbox-title", text: items.length ? `Pour moi (${items.length})` : "Rien pour vous pour l'instant." });
		for (const it of items) {
			const card = el.createDiv("nc-card nc-inbox-item");
			card.style.setProperty("--nc-color", colorOf(it.c));
			card.createDiv({ cls: "nc-inbox-note", text: it.file.basename });
			if (it.passage) card.createDiv({ cls: "nc-inbox-passage", text: `« ${it.passage} »` });
			const head = card.createDiv("nc-head");
			head.createSpan({ cls: "nc-author", text: it.c.author });
			head.createSpan({ cls: "nc-date", text: it.c.date });
			renderText(card.createDiv("nc-text"), it.c.text);
			card.onclick = () => this.plugin.reveal(it);
		}
	}
}

class Tab extends PluginSettingTab {
	constructor(plugin) { super(plugin.app, plugin); this.plugin = plugin; }
	hide() { if (this.plugin.inboxFor !== this.plugin.settings.author) this.plugin.scanAll(); }
	display() {
		this.containerEl.empty();
		new Setting(this.containerEl).setName("Auteur").setDesc("Nom écrit dans les nouveaux commentaires.")
			.addText((t) => t.setValue(this.plugin.settings.author).onChange(async (v) => {
				this.plugin.settings.author = authorName(v);
				await this.plugin.saveData(this.plugin.settings);
			}));
		new Setting(this.containerEl).setName("Signer mes modifications")
			.setDesc(`Quand vous modifiez une note, ses propriétés « ${SIGN_BY} » et « ${SIGN_ON} » prennent votre nom et la date.`)
			.addToggle((t) => t.setValue(this.plugin.settings.sign).onChange(async (v) => {
				this.plugin.settings.sign = v;
				await this.plugin.saveData(this.plugin.settings);
			}));
		new Setting(this.containerEl).setName("Ma couleur")
			.setDesc("Écrite dans chacun de vos commentaires : les autres la voient telle quelle, sur n'importe quel ordinateur. Par défaut : la couleur d'accent d'Obsidian.")
			.addColorPicker((cp) => cp.setValue(this.plugin.myColor()).onChange(async (v) => {
				this.plugin.settings.color = v;
				await this.plugin.saveData(this.plugin.settings);
			}))
			.addExtraButton((b) => b.setIcon("rotate-ccw").setTooltip("Revenir à la couleur d'accent").onClick(async () => {
				this.plugin.settings.color = "";
				await this.plugin.saveData(this.plugin.settings);
				this.display();
			}));
	}
}

Object.assign(module.exports, { parse, enabled, setProps, commentsKey, mentionRe, stack, clean, line, authorName }); // pour selftest.js
