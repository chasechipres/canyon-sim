// three.js itself, where "three" stands for this folder's version of it (three.ts), and the one piece of it that it keeps for itself.
declare module "three-itself" {
  export * from "three";
}
declare module "three/src/renderers/shaders/DFGLUTData.js" {
  /** How much a surface shines at each roughness and angle, which every lit material reads. */
  export function getDFGLUT(): import("three").DataTexture;
}
