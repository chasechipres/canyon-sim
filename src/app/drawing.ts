// The drawing of the opening view that's up while the site loads (scripts/opening.ts makes it). vite.config.ts puts this into the page itself, so the
// drawing is there from the first moment, before any other code has come. So it uses nothing from outside but what it's given.

/** Fit the drawing to the screen the way the camera will see the real view. */
export function fit(lens: (aspect: number) => number, dots: number) {
  const look = () => {
    const w = innerWidth, h = innerHeight, tall = (2 * Math.tan((lens(w / h) * Math.PI) / 360)) * dots, wide = (tall * w) / h;
    for (const svg of document.querySelectorAll("#loading .drawing svg")) {
      svg.setAttribute("viewBox", [-wide / 2, -tall / 2, wide, tall].join(" "));
      svg.querySelector("use")!.setAttribute("href", w < h ? "#tall" : "#wide");
    }
  };
  look();
  addEventListener("resize", look);
}
