package snapcards

import (
	"github.com/bonisoft3/pronto/k8s/schema"
	"github.com/bonisoft3/pronto/k8s/envs"
)

// App defines the release specification for the snapcards press.
App: schema.#ReleaseSpec & {
	name: *"snapcards" | string
	image: {
		tag: "latest"
	}

	replicas: 1

	resources: {
		requests: {
			cpu:    "100m"
			memory: "256Mi"
		}
		limits: {
			cpu:    "1000m"
			memory: "1Gi"
		}
	}

	// Eight runtime services and six bridges on one developer's kind node,
	// whose Docker VM is the whole of its memory: requested at what they idle
	// at, so all of them schedule.
	runtimeResources: requests: {cpu: "50m", memory: "64Mi"}
	airlockResources: requests: {cpu: "20m", memory: "64Mi"}

	render: {
		enabled: true
	}

	gateway: {
		enabled: true
	}
}

// Manifest streams generated for each target environment
kindManifests: (schema.#BuildManifests & {release: App, env: envs.Kind}).manifests
eksManifests:  (schema.#BuildManifests & {release: App, env: envs.EKS}).manifests
aksManifests:  (schema.#BuildManifests & {release: App, env: envs.AKS}).manifests
