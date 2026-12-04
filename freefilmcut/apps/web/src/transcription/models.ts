import type {
	TranscriptionModel,
	TranscriptionModelId,
} from "./types";

export const TRANSCRIPTION_MODELS: TranscriptionModel[] = [
	{
		id: "small",
		name: "Small",
		huggingFaceId: "rhasspy/faster-whisper-small-int8",
		description: "本机 int8，速度最快，适合快速草稿",
	},
	{
		id: "medium",
		name: "Medium",
		huggingFaceId: "mukowaty/faster-whisper-int8",
		description: "本机 int8，速度与准确度更均衡",
	},
	{
		id: "large-v3-turbo",
		name: "Large v3 Turbo",
		huggingFaceId: "Rhizkit/faster-whisper-large-v3-turbo-int8",
		description: "本机 int8，默认推荐，中文识别更准确",
	},
];

export const DEFAULT_TRANSCRIPTION_MODEL: TranscriptionModelId =
	"large-v3-turbo";