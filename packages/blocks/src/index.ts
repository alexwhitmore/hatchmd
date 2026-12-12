export * from './defs.ts'
export * from './check.ts'
export * from './complete.ts'
export * from './render.ts'
export { BASES_CHART_BUCKETS, CHART_BUCKETS, type ChartBucket, axisTexts, cutToFit, dateLabels, labelSteps, labelWidth } from './axisLabels.ts'
export { BLOCKS_CSS, customBlocksCss } from './css.ts'
export * from './custom.ts'
export * from './liveData.ts'
export * from './liveRedraw.ts'
export * from './siteParts.ts'
export * from './codeFrame.ts'
export * from './pageTree.ts'
export * from './promptLinks.ts'
export * from './web.ts'
// The player itself is @hatch/blocks/video, so an app (or the editor) loads it only with a video
export type { VideoOptions, VideoPlayer } from './video.ts'
export * from './videoMarkup.ts'
export * from './videoText.ts'
export { VIDEO_CSS } from './videoCss.ts'
export { VIDEO_JS } from './videoScript.ts'
export * from './interact.ts'
export { loadSketch, parseSketch, sketchProblems, type Sketch } from './sketchParse.ts'
export { SKETCH_JS } from './sketchStyle.ts'
export * from './guide.ts'
import { TABS_JS } from './render.ts'
import { CHARTS_JS, COPY_JS, FOLD_JS, MORE_JS, SCROLL_JS } from './interact.ts'
import { SKETCH_JS } from './sketchStyle.ts'
/**
 * Everything published pages need for blocks: tabs, chart tooltips, code copy buttons and folded code.
 * Each part is hand-written script text, so it doesn't depend on how this package was compiled.
 */
export const BLOCKS_JS = `${TABS_JS}\n${CHARTS_JS}\n${COPY_JS}\n${SCROLL_JS}\n${MORE_JS}\n${FOLD_JS}\n${SKETCH_JS}\n`
export * from './slidesGuide.ts'
export * from './makeGuide.ts'
