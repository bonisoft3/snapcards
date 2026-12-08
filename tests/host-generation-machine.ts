import {
	attribute,
	oracle,
	sequentialMachine,
	visible,
} from "./host-machine-authoring.ts";

const { machine, cases, step, checkpoint } = sequentialMachine({
	id: "generation-ownership-redraw",
	input: { viewport: { width: 375, height: 812 }, locale: "pt-BR" },
	caseAssertions: [oracle("no-errors")],
});
const studio = ".studio-container";
step("studio", { kind: "goto", path: "/generate" });
step("title", {
	kind: "fill",
	selector: "#topic-input",
	value: "Joaninhas do jardim",
});
step("details", {
	kind: "fill",
	selector: "#details-input",
	value: "Insetos pequenos sobre folhas verdes",
});
step("portuguese", { kind: "click", selector: "#draft-loc-pt" });
step("five-cards", {
	kind: "click",
	selector: "#count-pill-5",
	settled: attribute(studio, "data-count", "5"),
});
step("other-reader", { kind: "actor", name: "stranger" });
step("other-studio", { kind: "goto", path: "/generate" }, [
	oracle("value", { selector: "#topic-input", value: "" }),
]);
step("other-title", {
	kind: "fill",
	selector: "#topic-input",
	value: "Outro leitor",
});
step("owner", { kind: "actor", name: "owner" }, [
	oracle("value", { selector: "#topic-input", value: "Joaninhas do jardim" }),
	attribute(studio, "data-count", "5"),
]);
checkpoint("generation-private-draft", ["accept-generate"]);
step("generate", {
	kind: "click",
	selector: "#btn-create",
	settled: oracle("generated-deck", { title: "Joaninhas do jardim" }),
});
step("capture-deck", {
	kind: "remember",
	selector: "#preview-card-container",
	name: "data-set-id",
	memory: "deck",
});
const job = '#generation-jobs-list .gen-job-row[data-set-id="${deck}"]';
step("generated", {
	kind: "wait",
	settled: oracle("generation-settled", { selector: job }),
}, [
	oracle("text", {
		selector: `${job} .gen-job-name`,
		value: "Joaninhas do jardim",
	}),
]);
step("generated-cards", {
	kind: "wait",
	settled: oracle("count", {
		selector: "#preview-deck-strip .preview-strip-chip",
		value: 5,
	}),
}, [
	oracle("generation-ready", { selector: job }),
	oracle("count", {
		selector: "#preview-deck-strip .preview-strip-chip",
		value: 5,
	}),
]);
checkpoint("generation-completes", ["accept-generate"]);
step("explore", {
	kind: "click",
	selector: "#btn-open-explore",
	settled: visible(".shell-screen:not([hidden]) .btn-edit-card"),
});
step("reload-owner", {
	kind: "reload",
	settled: visible(".shell-screen:not([hidden]) .btn-edit-card"),
});
step("capture-url", { kind: "remember", source: "url", memory: "deck-url" });
step("stranger", { kind: "actor", name: "stranger" });
step("shared-deck", {
	kind: "goto",
	path: "${deck-url}",
	settled: visible("#btn-next"),
}, [
	oracle("hidden", { selector: ".shell-screen:not([hidden]) .btn-edit-card" }),
]);
step("return-owner", { kind: "actor", name: "owner" }, [
	visible(".shell-screen:not([hidden]) .btn-edit-card"),
]);
checkpoint("generation-owner-controls", ["accept-generate"]);
step("edit", {
	kind: "click",
	selector: ".shell-screen:not([hidden]) .btn-edit-card",
	settled: visible(".shell-screen:not([hidden]) #card-edit-sheet"),
}, [
	oracle("fits", { selector: ".shell-screen:not([hidden]) #card-edit-sheet" }),
]);
step("capture-art", {
	kind: "remember",
	selector: ".shell-screen:not([hidden]) #card-edit-sheet .card-edit-img",
	name: "src",
	memory: "art",
});
step("redraw-description", {
	kind: "fill",
	selector: ".shell-screen:not([hidden]) #card-edit-details",
	value: "Uma joaninha vermelha sobre uma folha",
});
const redraw = (value: string) =>
	oracle("redraw", {
		selector: ".shell-screen:not([hidden]) #card-edit-sheet .card-edit-form",
		value,
	});
step("redraw", {
	kind: "click",
	selector: ".shell-screen:not([hidden]) #card-edit-sheet .btn-regenerate",
	settled: oracle("changed", {
		selector: ".shell-screen:not([hidden]) #card-edit-sheet .card-edit-img",
		name: "src",
		memory: "art",
	}),
}, [
	oracle("changed", {
		selector: ".shell-screen:not([hidden]) #card-edit-sheet .card-edit-img",
		name: "src",
		memory: "art",
	}),
]);
step("redraw-completed", { kind: "wait", settled: redraw("drawn") }, [
	redraw("drawn"),
]);
checkpoint("generation-redraw", ["accept-edit-card"]);
step("capture-drawn", {
	kind: "remember",
	selector: ".shell-screen:not([hidden]) #card-edit-sheet .card-edit-img",
	name: "src",
	memory: "drawn",
});
step("capture-edited-front", {
	kind: "remember",
	selector: ".shell-screen:not([hidden]) .card-face.card-front",
	name: "data-front",
	memory: "edited-front",
}, [
	attribute(
		".shell-screen:not([hidden]) .card-face.card-front .plate-solo-visual .card-illustration-img",
		"src",
		"${drawn}",
	),
	oracle("same-attribute", {
		selector:
			'.shell-screen:not([hidden]) .card-rail-pill[data-front="${edited-front}"] .card-illustration-img',
		other: ".shell-screen:not([hidden]) #card-edit-sheet .card-edit-img",
		name: "src",
		replaceFrom: "/img/insecure/plain/",
		replaceTo: "/img/insecure/rs:fit:640:640/plain/",
	}),
]);
step("refused-description", {
	kind: "fill",
	selector: ".shell-screen:not([hidden]) #card-edit-details",
	value: "NSFW joaninha",
});
step("refusal", {
	kind: "click",
	selector: ".shell-screen:not([hidden]) #card-edit-sheet .btn-regenerate",
	settled: redraw("failed"),
}, [
	attribute(
		".shell-screen:not([hidden]) #card-edit-sheet .card-edit-img",
		"src",
		"${drawn}",
	),
]);
step("close-editor", {
	kind: "click",
	selector: ".shell-screen:not([hidden]) #card-edit-sheet .btn-edit-done",
}, [
	visible(".shell-screen:not([hidden]) .btn-edit-card"),
]);
checkpoint("generation-refusal-preserves-art", ["accept-edit-card"]);
const rail = ".shell-screen:not([hidden]) .play-card-rail .card-rail-item";
const deletion = `${rail}:nth-child(2) .card-delete`;
step("arm-delete", {
	kind: "click",
	selector: `${deletion} .btn-delete-card`,
	settled: attribute(deletion, "data-delete", "armed"),
}, [oracle("count", { selector: rail, value: 5 })]);
step("delete-reverts", {
	kind: "advance-clock",
	milliseconds: 4100,
	settled: attribute(deletion, "data-delete", "idle"),
}, [oracle("count", { selector: rail, value: 5 })]);
step("rearm-delete", {
	kind: "click",
	selector: `${deletion} .btn-delete-card`,
	settled: attribute(deletion, "data-delete", "armed"),
});
step("confirm-delete", {
	kind: "click",
	selector: `${deletion} .btn-delete-card`,
	settled: oracle("count", { selector: rail, value: 4 }),
}, [oracle("count", { selector: rail, value: 4 })]);
step("delete-counts", {
	kind: "wait",
	settled: oracle("text", {
		selector: ".shell-screen:not([hidden]) .desk-locale-pill b",
		value: "4",
	}),
}, [
	oracle("text", {
		selector: ".shell-screen:not([hidden]) .desk-locale-pill b",
		value: "4",
	}),
	oracle("text", {
		selector: ".shell-screen:not([hidden]) .contact-count-pill b",
		value: "4",
	}),
]);
checkpoint("generation-delete-card", ["accept-delete-card"]);
export const generationMachines = [machine];
export const generationCases = cases;
