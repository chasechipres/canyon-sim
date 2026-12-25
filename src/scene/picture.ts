// Pictures for the graphics card that don't also stay unpacked in the page's memory: a phone holds only so much, and
// closes a page that asks for more.
import * as THREE from "three";

export const unpack = (file: Blob): Promise<ImageBitmap> => createImageBitmap(file);

/** How to get each picture once more, for when the graphics card forgets everything. */
const sources = new Map<THREE.Texture, () => Promise<ImageBitmap>>();
/** Let go of a texture's own picture as soon as the card has it. */
export function onCardOnly(t: THREE.Texture, again: () => Promise<ImageBitmap>) {
  sources.set(t, again);
  t.onUpdate = () => letGo(t);
  t.addEventListener("dispose", () => {
    letGo(t);
    sources.delete(t);
  });
}
function letGo(t: THREE.Texture) {
  (t.image as Partial<ImageBitmap> | null)?.close?.();
  t.image = null;
}

/** An aerial photo, and the file it was unpacked from. */
export function photoTexture(p: ImageBitmap, file: Blob): THREE.Texture {
  const t = new THREE.Texture(p);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  t.needsUpdate = true;
  onCardOnly(t, () => unpack(file));
  return t;
}

/** The graphics card lost its pictures, as phones do to pages in the background: unpack them again. */
export async function repaint(): Promise<void> {
  for (const [t, again] of [...sources]) {
    const p = await again();
    if (!sources.has(t)) p.close(); // gone meanwhile
    else {
      letGo(t);
      t.image = p;
      t.needsUpdate = true;
    }
  }
}
