// Key the green screen out of the avatar's video, so the patient stands in the exam room instead of in a box.
//
// A pixel is background as far as its green outweighs its red and blue. Video compression blurs the green at the
// avatar's edges, so the alpha ramps between two thresholds rather than cutting, and green spill on hair and skin
// is pulled back to the stronger of red and blue.

/** Green above max(red, blue) by this much is fully background. */
export const OPAQUE_BELOW = 28;
export const CLEAR_ABOVE = 72;

/** Key RGBA pixels in place. */
export function keyGreen(pixels) {
  for (let index = 0; index < pixels.length; index += 4) {
    const red = pixels[index];
    const green = pixels[index + 1];
    const blue = pixels[index + 2];
    const other = red > blue ? red : blue;
    const excess = green - other;
    if (excess <= 0) continue;
    if (excess >= CLEAR_ABOVE) {
      pixels[index + 3] = 0;
      continue;
    }
    if (excess > OPAQUE_BELOW) pixels[index + 3] = Math.round(255 * (CLEAR_ABOVE - excess) / (CLEAR_ABOVE - OPAQUE_BELOW));
    pixels[index + 1] = other; // Spill suppression.
  }
  return pixels;
}
