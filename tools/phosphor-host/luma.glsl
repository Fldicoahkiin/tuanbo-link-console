// Author: gre
// License: MIT
// The standalone mask is unavailable in a two-image transition.
// Drive the wipe with the outgoing frame's luminance.
vec4 transition(vec2 uv) {
  vec4 outgoing = getFromColor(uv);
  float brightness = dot(outgoing.rgb, vec3(0.2126, 0.7152, 0.0722));
  return mix(getToColor(uv), outgoing, step(progress, 0.0001 + 0.9998 * brightness));
}
