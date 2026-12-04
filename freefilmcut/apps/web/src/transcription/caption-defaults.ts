export const DEFAULT_WORDS_PER_CAPTION = 3;
/** Approx. CJK characters per on-screen caption line. */
export const DEFAULT_CHARS_PER_CAPTION = 14;
export const MIN_CAPTION_DURATION_SECONDS = 0.8;
/**
 * Word-gap used to rebuild Whisper-style segments when only word timestamps
 * exist (Captions panel + AI clipper). Must stay in sync with ASR worker.
 */
export const WORD_SEGMENT_GAP_SEC = 0.6;
