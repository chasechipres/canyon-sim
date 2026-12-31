// Pictures for the graphics card that don't also stay unpacked in the page's memory: a phone holds only so much, and
// closes a page that asks for more.
import * as THREE from "three";

export const unpack = (file: Blob): Promise<ImageBitmap> => createImageBitmap(file);

/** Let go of a texture's own picture as soon as the card has it. */
export function onCardOnly(t: THREE.Texture) {
  t.onUpdate = () => letGo(t);
  t.addEventListener("dispose", () => letGo(t));
}
function letGo(t: THREE.Texture) {
  (t.image as Partial<ImageBitmap> | null)?.close?.();
  t.image = null;
}

/** An aerial photo. */
export function photoTexture(p: ImageBitmap): THREE.Texture {
  const t = new THREE.Texture(p);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  t.needsUpdate = true;
  onCardOnly(t);
  return t;
}
