import { BaseNode } from "./base-node";
import type { BackgroundFillSettings } from "@/background/fill";
import type { ClipBeautyParams } from "@/beauty";
import type { ChromaKeySettings } from "@/chroma-key";
import type { SmartMatteSettings } from "@/smart-matte/settings";
import type {
	ColorCorrectionSettings,
	ResolvedColorCorrection,
} from "@/color-correction";
import type { ColorGradeSettings } from "@/color-grade";
import type { Effect, EffectPass } from "@/effects/types";
import type { Mask } from "@/masks/types";
import type { BlendMode, Transform } from "@/rendering";
import type { MediaAnimAssignment, RetimeConfig, VisualElement } from "@/timeline";

export interface VisualNodeParams {
	/** Timeline element id — used for live canvas-drag position overlays. */
	elementId?: string;
	duration: number;
	timeOffset: number;
	trimStart: number;
	trimEnd: number;
	retime?: RetimeConfig;
	/** When true, play trimmed source from end→start (orthogonal to retime). */
	reversed?: boolean;
	transform: Transform;
	animations?: VisualElement["animations"];
	opacity: number;
	blendMode?: BlendMode;
	effects?: Effect[];
	masks?: Mask[];
	/** Base (un-animated) keyer settings, sampled per frame in `resolve`. */
	chromaKey?: ChromaKeySettings;
	/** Smart matte settings; compositor-ready when status is `ready`. */
	smartMatte?: SmartMatteSettings;
	/** Baked matte media bound from `smartMatte.matteAssetId` in scene-build. */
	smartMatteSource?: SmartMatteSourceBinding;
	/** Base grade; sampled per frame in `resolve` (keyframes). */
	colorGrade?: ColorGradeSettings;
	/** Base correction; sampled per frame in `resolve` (intensity keyframes). */
	colorCorrection?: ColorCorrectionSettings;
	/** Active beauty params (flat `beauty.*` keys); null/absent when inactive. */
	beauty?: ClipBeautyParams | null;
	/** Clip-anim library assignment (image/video). */
	mediaAnims?: MediaAnimAssignment;
}

export interface ResolvedVisualNodeState {
	localTime: number;
	transform: Transform;
	opacity: number;
	effectPasses: EffectPass[][];
	/** Keyer sampled at `localTime`; null when the clip has no keyer. */
	chromaKey: ChromaKeySettings | null;
	/** Active smart matte; null when disabled or matte not ready. */
	smartMatte: SmartMatteSettings | null;
	/** Full grade at `localTime`; null when identity (skip shader). */
	colorGrade: ColorGradeSettings | null;
	/** Active correction at `localTime`; null when disabled or unanalyzed. */
	colorCorrection: ResolvedColorCorrection | null;
	/** Active beauty at `localTime`; null/absent when all sliders are zero. */
	beauty?: ClipBeautyParams | null;
}

/**
 * One side of a cut, unpainted: the compositor draws fill + placed media into
 * its own GPU target, which the transition pack samples as uFrom / uTo.
 */
export type CutTransitionSide = {
	source: CanvasImageSource;
	sourceWidth: number;
	sourceHeight: number;
	/** Pixels never change for this source object (still image). */
	sourceIsStatic: boolean;
	/** Distinguishes frames when a pooled source object is reused (video). */
	frameKey: string;
	transform: Transform;
	opacity: number;
	backgroundFill: BackgroundFillSettings;
	styleSource: { source: CanvasImageSource; width: number; height: number } | null;
	/** Null when identity. */
	colorGrade: ColorGradeSettings | null;
	/** Null when inactive. */
	colorCorrection: ResolvedColorCorrection | null;
	/** Null/absent when beauty is inactive. */
	beauty?: ClipBeautyParams | null;
	/** Timeline element id of this side (beauty analysis key). */
	elementId?: string;
	clipLocalTime: number;
	clipDurationSec: number;
	mediaAnims?: MediaAnimAssignment;
	/** Baked smart matte (same as normal clip layers) for uFrom / uTo sides. */
	smartMatte?: SmartMatteSettings | null;
	smartMatteFrame?: ResolvedSmartMatteFrame | null;
};

/** Dual-sampled cut: outgoing (from) and incoming (to) sides for a transition pack. */
export type CutTransitionComposite = {
	packId: string;
	packTimelineTimeSec: number;
	from: CutTransitionSide;
	to: CutTransitionSide;
};

export type SmartMatteSourceBinding = {
	matteAssetId: string;
	url: string;
	file: File;
	type: "image" | "video";
	/**
	 * Source-media seconds at matte t=0 (clip trimStart when the matte was baked).
	 * Seek matte at `sourceTimeSec - matteOriginSec`.
	 */
	matteOriginSec?: number;
};

export type ResolvedSmartMatteFrame = {
	source: CanvasImageSource;
	width: number;
	height: number;
	frameKey?: string;
};

export interface ResolvedVisualSourceNodeState extends ResolvedVisualNodeState {
	source: CanvasImageSource;
	sourceWidth: number;
	sourceHeight: number;
	/**
	 * Distinguishes decoded frames when a pooled canvas is reused (video).
	 * Same key + same source object → GPU copy is current, skip re-upload.
	 */
	sourceFrameKey?: string;
	/** Baked matte frame at clip-local time; set when smart matte is compositor-ready. */
	smartMatteFrame?: ResolvedSmartMatteFrame | null;
	/** Set while the playhead is inside this clip's cut-transition window. */
	cutTransition?: CutTransitionComposite;
}

export abstract class VisualNode<
	Params extends VisualNodeParams = VisualNodeParams,
	Resolved extends ResolvedVisualNodeState = ResolvedVisualNodeState,
> extends BaseNode<Params, Resolved> {}
