import type {
	TranscriptionModel,
	TranscriptionModelId,
} from "./types";

export const TRANSCRIPTION_MODELS: TranscriptionModel[] = [
	{
		id: "small",
		name: "Small",
		huggingFaceId: "rhasspy/faster-whisper-small-int8",
		description: "int8",
	},
	{
		id: "medium",
		name: "Medium",
		huggingFaceId: "mukowaty/faster-whisper-int8",
		description: "int8",
	},
	{
		id: "large-v3-turbo",
		name: "Large v3 Turbo",
		huggingFaceId: "Rhizkit/faster-whisper-large-v3-turbo-int8",
		description: "int8",
	},
];

export const DEFAULT_TRANSCRIPTION_MODEL: TranscriptionModelId =
	"large-v3-turbo";