package snapcards

// Each card's picture at each level is a CardArt row whose machine invokes
// illustrate-card, so a refusal or a retry touches that card alone
// (docs/index.md#generation). The text effects fan the rows out
// (services/database/sql/017_card_art_fan_out.sql); the deck-level drain
// keeps DeckLevel's counts, which Cortex connects to progress and the form.
code: state: entities: {
	CardArt: {
		id: "0xe86b9564aeac909a"
		table:      "card_art"
		durability: "live"
		access: {scope: "public"}
		fields: [
			{ordinal: 1, name: "id", type: "string", pk: true, cel: "this.size() > 0"},
			{ordinal: 2, name: "card_id", type: "string", cel: "this.size() > 0"},
			{ordinal: 3, name: "set_id", type: "string", cel: "this.size() > 0"},
			// run-<n>: a deck generated again takes new ledger keys.
			{ordinal: 4, name: "run", type: "string", cel: "this.size() > 0"},
			{ordinal: 5, name: "level", type: "int32", cel: "this in [2, 3]"},
			{ordinal: 6, name: "position", type: "int32", cel: "this >= 1"},
			// The text level's English description and framing: the picture is now
			// drawn from the card's word and the reader's own text alone.
			{ordinal: 7, name: "subject", type: "string", retired: true},
			{ordinal: 8, name: "frame_percent", type: "int32", retired: true},
			{ordinal: 9, name: "status", type: "string", cel: "this in ['waiting', 'pending', 'drawn', 'failed', 'unknown']"},
			// Why a failed or unknown card has no art: the provider's refusal.
			{ordinal: 10, name: "detail", type: "string", cel: "this.size() >= 0"},
			// A reader's redraw: their description, in the deck's language,
			// which illustrate-card translates before drawing; empty draws the word alone.
			{ordinal: 11, name: "description", type: "string", default: "''", cel: "this.size() >= 0"},
			// How many redraws the row took: a redraw is a new key and a new seed.
			{ordinal: 12, name: "redraws", type: "int32", default: "0", cel: "this >= 0"},
		]
	}
	DeckLevel: {
		id: "0xf98ced57ed9a218d"
		table:      "deck_level"
		durability: "live"
		access: {scope: "public"}
		fields: [
			{ordinal: 1, name: "id", type: "string", pk: true, cel: "this.size() > 0"},
			{ordinal: 2, name: "set_id", type: "string", cel: "this.size() > 0"},
			{ordinal: 3, name: "level", type: "int32", cel: "this in [2, 3]"},
			// The newest run among the level's rows: a tab tells this run's
			// settled text from a deck generated before.
			{ordinal: 4, name: "run", type: "string", cel: "this.size() > 0"},
			{ordinal: 5, name: "total", type: "int32", cel: "this >= 0"},
			{ordinal: 6, name: "drawn", type: "int32", cel: "this >= 0"},
			{ordinal: 7, name: "failed", type: "int32", cel: "this >= 0"},
			{ordinal: 8, name: "unknown", type: "int32", cel: "this >= 0"},
			// Waiting for its level-2 sibling or for its image.
			{ordinal: 9, name: "pending", type: "int32", cel: "this >= 0"},
			{ordinal: 10, name: "status", type: "string", cel: "this in ['running', 'complete', 'partial', 'failed']"},
		]
	}
	// One progress row survives screen detachment; DeckProgressMachine joins
	// the levels and exposes its current phase to attached forms.
	DeckProgress: {
		id: "0x94c353ea699a649e"
		table:      "deck_progress"
		durability: "live"
		access: {scope: "public"}
		fields: [
			{ordinal: 1, name: "id", type: "string", pk: true, cel: "this.size() > 0"},
			// The newest run the progress is of: a deck generated again starts over.
			{ordinal: 2, name: "run", type: "string", cel: "this.size() > 0"},
			{ordinal: 3, name: "status", type: "string", cel: "this in ['drafting', 'drawing2', 'drawing23', 'drawn2_complete', 'drawn2_partial', 'drawn2_failed', 'drawing3_complete', 'drawing3_partial', 'drawing3_failed', 'done', 'partial', 'failed']"},
		]
	}
}

// The no-art frame a card shows once no level drew it and none still might.
_noArt: {
	op:    "update"
	table: "flashcard"
	values: back: "data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20256%20256%22%20width%3D%22256%22%20height%3D%22256%22%20data-tier%3D%22tier-none%22%3E%3Crect%20width%3D%22256%22%20height%3D%22256%22%20fill%3D%22%23FFFFFF%22%2F%3E%3Crect%20x%3D%2288%22%20y%3D%2280%22%20width%3D%2280%22%20height%3D%2264%22%20rx%3D%228%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%22102%22%20r%3D%226%22%20fill%3D%22%23A8A29E%22%2F%3E%3Cpath%20d%3D%22M89%20135l24-22%2016%2014%2013-12%2025%2022%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Cpath%20d%3D%22M80%20160L176%2064%22%20stroke%3D%22%23DC2626%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E"
	rawWhere: """
		id = NEW.card_id
		  AND NOT EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.id <> NEW.id AND s.status IN ('waiting', 'pending', 'drawn'))
		  AND (NEW.level = 3 OR EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.level = 3))
		"""
}


code: state: effects: "illustrate-card": {
	key: ["id", "run", "redraws"]
	// The card's word and the deck's title, details and audience as the reader wrote them:
	// nothing a model wrote reaches the image model but the card's word itself.
	input: {
		level:        "NEW.level"
		position:     "NEW.position"
		description:  "NEW.description"
		redraws:      "NEW.redraws"
		word:         {raw: "(SELECT f.front FROM flashcard f WHERE f.id = NEW.card_id)"}
		title:        {raw: "(SELECT s.name FROM card_set s WHERE s.id = NEW.set_id)"}
		details:      {raw: "(SELECT s.details FROM card_set s WHERE s.id = NEW.set_id)"}
		audience_key: {raw: "(SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id)"}
		audience:     {raw: "(SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id)"}
	}
	sink: {
		ai:         "image"
		tier:       "heavy"
		idempotent: true
	}
	note: "tsbifrost AI gateway image synthesis is deterministic per (id, run, redraws) key: the level picks the tier, the position and the redraw the seed, and the reader's words are translated by the cheap text tier first"
	ensures: {
		"never throws on valid input": "thrown == ''"
		"only calls AI endpoints":      "calls.all(c, c.path == '/v1/chat/completions' || c.path == '/v1/images/generations')"
		"retries capacity, rate limits, uncoded 5xx, and lost calls": "!calls.exists(c, has(c.thrown) || (has(c.status) && (c.status == 429 || (has(c.response) && has(c.response.error) && string(c.response.error).startsWith('3040:')) || (c.status >= 500 && (!has(c.response) || !has(c.response.error) || !string(c.response.error).contains('8007:')))))) || has(result.retry)"
		"fails client refusals and coded non-3040 refusals":        "!calls.exists(c, !has(c.thrown) && has(c.status) && ((c.status >= 400 && c.status < 500 && c.status != 429) || (c.status >= 500 && has(c.response) && has(c.response.error) && string(c.response.error).contains('8007:')))) || has(result.failed)"
	}
	let _baseCard = {
		level:        *3 | int
		position:     *3 | int
		redraws:      *0 | int
		description:  *"" | string
		word:         *"Caju" | string | null
		title:        *"Frutas do Brasil" | string
		details:      *"só frutas nativas" | string
		audience_key: *"diff_kids" | string
		audience:     *"" | string
	}
	let _google = {illustrationModel: {provider: "google", model: "gemini-test-image"}}
	let _cajuEn = {status: 200, body: {choices: [{message: {content: "```json\n{\"word\":\"Cashew apple\",\"title\":\"Fruits of Brazil\",\"details\":\"only native fruits\"}\n```"}}]}}
	let _png = {status: 200, body: {data: [{b64_json: "iVBORw0KGgoAAA"}]}}
	let _jpeg = {status: 200, body: {data: [{b64_json: "/9j/4AAQSkZJRg"}]}}
	examples: [
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [_cajuEn, _png]
			expect:  "size(calls) == 2 && calls[0].path == '/v1/chat/completions' && calls[1].path == '/v1/images/generations' && calls[0].body.messages[1].content == '{\"word\":\"Caju\",\"title\":\"Frutas do Brasil\",\"details\":\"só frutas nativas\"}' && calls[1].body.tier == 'cheap' && calls[1].body.size == '256x256' && calls[1].body.seed == 668 && calls[1].body.prompt.startsWith(\"Subject: a single Cashew apple (Caju). Context: Fruits of Brazil; only native fruits. Style: a colorful children's picture-book illustration\") && calls[1].body.prompt.endsWith('Isolated on a pure white (#FFFFFF) background that runs to every edge of the image; the subject fills the frame.') && calls[1].body.negative_prompt.contains('text, words, letters') && !calls[1].body.prompt.contains('No text') && result.done.image['$blob'].base64 == 'iVBORw0KGgoAAA' && result.done.image['$blob'].type == 'image/png'"
		},
		{
			input:   _baseCard & {level: 2, word: "Paca", title: "Animais do Brasil", details: ""}
			flags:   _google
			answers: [{status: 200, body: {choices: [{message: {content: "```json\n{\"word\":\"Paca\",\"title\":\"Animals of Brazil\"}\n```"}}]}}, _png]
			expect:  "calls[1].body.prompt.startsWith('Subject: a single Paca. Context: Animals of Brazil.')"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [_jpeg]
			expect:  "size(calls) == 1 && calls[0].path == '/v1/images/generations' && calls[0].body.tier == 'heavy' && calls[0].body.seed == 2095 && calls[0].body.prompt.startsWith(\"Subject: a single Caju. Context: Frutas do Brasil; só frutas nativas. Style: a colorful children's picture-book illustration\") && result.done.image['$blob'].base64 == '/9j/4AAQSkZJRg' && result.done.image['$blob'].type == 'image/jpeg'"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [{status: 200, body: {data: [{b64_json: "R0lGODlh"}]}}]
			expect:  "has(result.failed)"
		},
		{
			input:   _baseCard & {audience_key: "diff_toddler"}
			flags:   _google
			answers: [_png]
			expect:  "calls[0].body.prompt.contains('Style: a simple flat cartoon icon for toddlers')"
		},
		{
			input:   _baseCard & {audience_key: "diff_teens"}
			flags:   _google
			answers: [_png]
			expect:  "calls[0].body.prompt.contains('Style: a realistic studio photograph')"
		},
		{
			input:   _baseCard & {audience_key: "", audience: "adultos que aprendem português"}
			flags:   _google
			answers: [_png]
			expect:  "calls[0].body.prompt.contains('Target age range: adultos que aprendem português.')"
		},
		{
			input:   _baseCard & {audience_key: ""}
			flags:   _google
			answers: [_png]
			expect:  "!calls[0].body.prompt.contains('Style:') && !calls[0].body.prompt.contains('Target age range')"
		},
		{
			input:   _baseCard & {level: 2, audience_key: "", audience: "adultos que aprendem português"}
			flags:   _google
			answers: [{status: 200, body: {choices: [{message: {content: "{\"word\":\"Cashew apple\",\"title\":\"Fruits of Brazil\",\"details\":\"only native fruits\",\"audience\":\"adults learning Portuguese\"}"}}]}}, _png]
			expect:  #"calls[0].body.messages[1].content.contains('"audience":"adultos que aprendem português"') && calls[1].body.prompt.contains('Target age range: adults learning Portuguese.')"#
		},
		{
			input: _baseCard & {audience_key: "diff_babies"}
			flags: _google
			expect: "size(calls) == 0 && has(result.failed)"
		},
		{
			input:   _baseCard & {word: "Riacho", title: "Hidrografia", details: "", audience_key: "", audience: "Crianças 9 a 12"}
			flags:   _google
			answers: [_jpeg]
			expect:  "calls[0].body.prompt.endsWith('No text, letters, labels, arrows or diagrams. Draw the one subject itself, not a cross-section, map or scene.')"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [{status: 503, body: {error: "3040: Capacity temporarily exceeded, please try again.", provider: "cloudflare", model: "flux-1-schnell", tier: "heavy"}}]
			expect:  "result.retry == '3040 3040: Capacity temporarily exceeded, please try again.'"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [{status: 503, body: {error: "AiError: 3040: Capacity temporarily exceeded, please try again.", provider: "cloudflare", model: "flux-1-schnell", tier: "heavy"}}]
			expect:  "result.retry == '3040 AiError: 3040: Capacity temporarily exceeded, please try again.'"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [{status: 429, body: {error: "slow down"}}]
			expect:  "result.retry == '429 rate limited'"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [{status: 503, body: {error: "fetch failed", provider: "cloudflare", model: "flux-1-schnell", tier: "heavy"}}]
			expect:  "result.retry == '503 provider error'"
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [_cajuEn, {status: 500, body: "busy"}]
			expect:  "result.retry == '500 provider error'"
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [_cajuEn, {throw: "connection reset"}]
			expect:  "result.retry == 'network connection reset'"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [{status: 503, body: {error: "8007: Input prompt contains NSFW content.", provider: "cloudflare", model: "flux-1-schnell", tier: "heavy"}}]
			expect:  "result.failed.status == 503 && result.failed.code == '8007' && result.failed.detail.error == '8007: Input prompt contains NSFW content.'"
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [_cajuEn, {status: 400, body: {error: "bad prompt"}}]
			expect:  "result.failed.status == 400 && result.failed.detail.error == 'bad prompt'"
		},
		{
			input:   _baseCard
			flags:   _google
			answers: [{status: 200, body: {data: []}}]
			expect:  "result.failed.status == 502 && result.failed.detail == 'the answer carries no image'"
		},
		{
			input:   _baseCard & {description: "Um caju maduro no galho", redraws: 2}
			flags:   _google
			answers: [_png]
			expect:  "calls[0].body.prompt.startsWith('Subject: a single Caju: Um caju maduro no galho. Context:') && calls[0].body.seed == 17933 && result.done.image['$blob'].base64 == 'iVBORw0KGgoAAA' && result.done.image['$blob'].type == 'image/png'"
		},
		{
			input:   _baseCard & {level: 2, description: "Um caju maduro no galho", redraws: 2}
			flags:   _google
			answers: [{status: 200, body: {choices: [{message: {content: "{\"word\":\"Cashew apple\",\"title\":\"Fruits of Brazil\",\"details\":\"only native fruits\",\"description\":\"a ripe cashew on a branch\"}"}}]}}, _png]
			expect:  #"calls[0].body.messages[1].content.contains('"description":"Um caju maduro no galho"') && calls[1].body.prompt.startsWith('Subject: a single Cashew apple (Caju): a ripe cashew on a branch. Context:')"#
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [{status: 429, body: {error: "slow down"}}]
			expect:  "size(calls) == 1 && calls[0].path == '/v1/chat/completions' && result.retry == '429 rate limited'"
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [{throw: "connection reset"}]
			expect:  "size(calls) == 1 && calls[0].path == '/v1/chat/completions' && result.retry == 'network connection reset'"
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [{status: 400, body: {error: "bad"}}]
			expect:  "size(calls) == 1 && result.failed.status == 400 && result.failed.detail.error == 'bad'"
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [{status: 200, body: {choices: [{message: {content: "  "}}]}}]
			expect:  "size(calls) == 1 && has(result.retry)"
		},
		{
			input:   _baseCard & {level: 2}
			flags:   _google
			answers: [{status: 200, body: {choices: [{message: {content: "{\"title\":\"Fruits of Brazil\"}"}}]}}]
			expect:  "size(calls) == 1 && has(result.retry)"
		},
		{
			input:  {level: 3, position: 3, description: "", word: "Caju", title: "Frutas do Brasil", details: "só frutas nativas", audience_key: "diff_kids", audience: ""}
			flags:  _google
			throws: "redraws"
		},
		{
			input: _baseCard & {word: null}
			flags: _google
			expect: "size(calls) == 0 && has(result.failed)"
		},
		{
			input:   _baseCard
			flags:   {illustrationModel: {provider: "cloudflare", model: " @cf/new-image\n"}}
			answers: [_cajuEn, _png]
			expect:  "size(calls) == 2 && calls[0].body.tier == 'cheap' && !has(calls[0].body.route) && !has(calls[0].body.model) && calls[1].body.tier == 'heavy' && calls[1].body.route == 'cloudflare' && calls[1].body.model == '@cf/new-image'"
		},
		{
			input: _baseCard
			flags: {illustrationModel: {provider: "google", model: ""}}
			expect: "size(calls) == 0 && result.failed.status == 422 && result.failed.detail == 'illustrationModel needs a provider and model ID'"
		},
		{
			input:   _baseCard
			flags:   {illustrationModel: {provider: "sdcpp", model: "auto"}}
			answers: [_png]
			expect:  "calls[0].body.provider == 'sdcpp' && calls[0].body.model == 'auto'"
		},
	]
}

code: state: drains: "deck-level": {
	// A deleted card leaves the counts, and its art rows go once settled.
	on: ["card_art", "flashcard"]
	call: "snapcards_count_art"
}

_fanOut: {name: "card-art-fan-out", call: "snapcards_fan_out_art"}
_advance: {name: "deck-advance", call: "snapcards_advance_decks"}

code: capabilities: hatches: "card-art-fan-out": {
	kind:  "sql"
	files: ["services/database/sql/017_card_art_fan_out.sql"]
	note:  "a text level's outcome becomes one CardArt row per card, and its words the cards' words; a relational effect writes one row"
}

code: capabilities: hatches: "deck-advance": {
	kind:  "sql"
	files: ["migrations/20261105_cortex_generation.sql"]
	note:  "the chart source adapter observes relational facts and dispatches events"
}

code: state: invariants: {
	"card-art-matches-flashcard-deck": {
		sql: """
			SELECT a.id AS art_id, a.card_id, a.set_id AS art_set_id, f.set_id AS card_set_id
			FROM public.card_art a
			JOIN public.flashcard f ON f.id = a.card_id
			WHERE a.set_id <> f.set_id
			"""
		note: "every card_art row whose flashcard exists belongs to the same deck as that flashcard"
	}
	"card-art-unique-card-level": {
		sql: """
			SELECT a.id AS first_id, b.id AS second_id, a.card_id, a.level
			FROM public.card_art a
			JOIN public.card_art b ON a.card_id = b.card_id AND a.level = b.level
			WHERE a.id < b.id
			"""
		note: "a flashcard has at most one card_art row per level"
	}
}
