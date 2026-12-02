declare const __TBLINK_AI_LIGHTING__: boolean;

// Replaced at compile time in the main process, preload and renderer.
export const includesAiLighting = typeof __TBLINK_AI_LIGHTING__ !== 'undefined' && __TBLINK_AI_LIGHTING__;
