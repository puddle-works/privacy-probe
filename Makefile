include puddle.mk

.PHONY: test test-container
test: ## Run the unit tests (every test under extensions/models/; none is skipped)
	$(DENO) test --allow-read --allow-write --allow-run --allow-env --allow-net extensions/models/

STAND_IN_IMAGE = docker.io/denoland/deno:debian-2.9.9
BOX = extensions/models/privacy_probe/box

test-container: ## Run the container tests: needs podman and PRIVACY_PROBE_SANDBOX_KEY
	@test -n "$$PRIVACY_PROBE_SANDBOX_KEY" || { echo "test-container: PRIVACY_PROBE_SANDBOX_KEY is not set: a throwaway collective's extensions:read token (see README)" >&2; exit 1; }
	@set -eu; v=$$(swamp --version | awk '{print $$2}'); image="localhost/puddleworks-privacy-probe:$$v"; \
	podman image exists "$$image" || podman build --build-arg SWAMP_VERSION="$$v" -t "$$image" -f $(BOX)/Containerfile.txt $(BOX); \
	podman image exists $(STAND_IN_IMAGE) || podman pull $(STAND_IN_IMAGE); \
	PRIVACY_PROBE_IMAGE="$$image" $(DENO) test --allow-read --allow-write --allow-run --allow-env --allow-net tests/container/
