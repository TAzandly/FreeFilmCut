"use client";

import { Button } from "@/components/ui/button";
import { useFileUpload } from "@/media/use-file-upload";
import { importVfxPackFiles } from "@/vfxpack/import-vfxpack-files";
import type { LoadedVfxPack, PrimaryVfxPackType } from "@/vfxpack/types";
import { HugeiconsIcon } from "@hugeicons/react";
import { CloudUploadIcon } from "@hugeicons/core-free-icons";

export function VfxPackImportButton({
	expectTypes,
	label = "Import VfxPack",
	size = "sm",
	onImported,
}: {
	expectTypes?: PrimaryVfxPackType[] | null;
	label?: string;
	size?: "sm" | "default";
	onImported?: (packs: LoadedVfxPack[]) => void;
}) {
	const { openFilePicker, fileInputProps } = useFileUpload({
		accept: ".vfxpack,application/zip",
		multiple: true,
		onFilesSelected: (files) => {
			void importVfxPackFiles({ files, expectTypes }).then((packs) => {
				if (packs.length > 0) onImported?.(packs);
			});
		},
	});

	return (
		<>
			<input {...fileInputProps} accept=".vfxpack,application/zip" />
			<Button variant="secondary" size={size} onClick={openFilePicker}>
				<HugeiconsIcon icon={CloudUploadIcon} className="size-4" />
				{label}
			</Button>
		</>
	);
}
