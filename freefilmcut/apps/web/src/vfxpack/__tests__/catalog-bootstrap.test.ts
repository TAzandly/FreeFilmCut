import { describe, expect, test, beforeEach } from "bun:test";
import {
	beginCatalogBootstrap,
	markCatalogSourceDone,
	resetCatalogBootstrapForTests,
} from "@/vfxpack/catalog-bootstrap";
import { usePackCatalogStore } from "@/vfxpack/catalog-store";

describe("catalog-bootstrap", () => {
	beforeEach(() => {
		resetCatalogBootstrapForTests();
	});

	test("ready only after all sources finish", () => {
		beginCatalogBootstrap(2);
		expect(usePackCatalogStore.getState().ready).toBe(false);
		markCatalogSourceDone();
		expect(usePackCatalogStore.getState().ready).toBe(false);
		markCatalogSourceDone();
		expect(usePackCatalogStore.getState().ready).toBe(true);
	});
});
