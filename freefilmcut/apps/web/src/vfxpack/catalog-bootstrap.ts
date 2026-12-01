import { usePackCatalogStore } from "@/vfxpack/catalog-store";

/**
 * Builtin + user catalog loaders run in parallel after F5. Whichever finished
 * first used to flip `ready` while the other was still restoring — so a
 * timeline transition hydrate could miss the catalog row and never retry on a
 * paused preview.
 *
 * Both loaders must call `markCatalogSourceDone` before `ready` becomes true.
 */
let remaining = 0;
let bootstrapped = false;

export function beginCatalogBootstrap(sourceCount = 2): void {
	remaining = Math.max(1, sourceCount);
	bootstrapped = true;
	usePackCatalogStore.getState().setReady(false);
}

export function markCatalogSourceDone(): void {
	if (!bootstrapped) {
		// Loader called without begin (tests / late import) — still allow ready.
		usePackCatalogStore.getState().setReady(true);
		return;
	}
	remaining = Math.max(0, remaining - 1);
	if (remaining === 0) {
		usePackCatalogStore.getState().setReady(true);
	}
}

/** Test helper. */
export function resetCatalogBootstrapForTests(): void {
	remaining = 0;
	bootstrapped = false;
	usePackCatalogStore.getState().setReady(false);
}
