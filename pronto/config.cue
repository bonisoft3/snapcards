package prontoproject

import "github.com/bonisoft3/pronto/distribution"

pronto: distribution.#Project

// Stripe's CLI forwards signed test-mode webhooks to the local commerce hatch.
pronto: tools: "github:stripe/stripe-cli": "v1.55.3"

pronto: tools: "github:Z3Prover/z3": {
    version: "z3-4.15.4"
    matching_regex: "^z3-.*\\.zip$"
}

// release@k8s on kind (pronto's k8s/release.nu): ctlptl makes the cluster
// with kind, kubectl applies, helm renders the operators' charts.
pronto: tools: {
	"github:tilt-dev/ctlptl":       "v0.9.6"
	"github:kubernetes-sigs/kind":  "v0.32.0"
	"http:kubectl": {
		version: "1.36.7"
		platforms: {
			for platform, asset in {
				"linux-x64":        "linux/amd64/kubectl"
				"linux-arm64":      "linux/arm64/kubectl"
				"linux-x64-musl":   "linux/amd64/kubectl"
				"linux-arm64-musl": "linux/arm64/kubectl"
				"macos-x64":        "darwin/amd64/kubectl"
				"macos-arm64":      "darwin/arm64/kubectl"
				"windows-x64":      "windows/amd64/kubectl.exe"
				"windows-arm64":    "windows/arm64/kubectl.exe"
			} {
				"\(platform)": url: "https://dl.k8s.io/v{{ version }}/bin/\(asset)"
			}
		}
	}
	"http:helm": {
		version: "4.2.4"
		platforms: {
			for platform, asset in {
				"linux-x64":        "linux-amd64.tar.gz"
				"linux-arm64":      "linux-arm64.tar.gz"
				"linux-x64-musl":   "linux-amd64.tar.gz"
				"linux-arm64-musl": "linux-arm64.tar.gz"
				"macos-x64":        "darwin-amd64.tar.gz"
				"macos-arm64":      "darwin-arm64.tar.gz"
				"windows-x64":      "windows-amd64.zip"
				"windows-arm64":    "windows-arm64.zip"
			} {
				"\(platform)": url: "https://get.helm.sh/helm-v{{ version }}-\(asset)"
			}
		}
	}
}
