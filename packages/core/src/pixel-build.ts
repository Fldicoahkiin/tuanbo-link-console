declare const __TBLINK_PIXEL_DESK__: boolean;

// Only the isolated test build can load the retired pixel workspace. Project fields stay readable.
export const includesPixelDesk = typeof __TBLINK_PIXEL_DESK__ !== 'undefined' && __TBLINK_PIXEL_DESK__;
